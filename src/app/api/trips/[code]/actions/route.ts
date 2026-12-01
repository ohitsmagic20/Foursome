import { after } from 'next/server';
import type { Car, Cup, GameKind, Games, SideGame, CupFormat, Kind, LodgingData, Member, Trip } from '@/lib/shared';
import type { DateData } from '@/lib/shared';
import { requirePass, passInfo } from '@/lib/pass';
import { applyGameScore, applyScore, freeCupRound, autoRooms, lockedOf, buildMatches, CUP_FORMATS, cupScore, draftTurn, groupsFromMatches, pts, seededShuffle, nightsOf, openVotes, payHandle, rangeLabel } from '@/lib/shared';
import { airport, bed, body, db, handle, HttpError, int, loadState, logError, memberFromRequest, firstIn, rateLimit, str, tripByCode } from '@/lib/server';
import { findStay, geocode } from '@/lib/geo';
import { notify, type PushMessage } from '@/lib/push';
import { DEADLINE_KINDS, DECISION, type DeadlineKind } from '@/lib/deadlines';
import { ideaBySlug } from '@/lib/ideas';
import { typicalFee } from '@/data/templates';
import { APP_URL, emailableCount, emailMembers, planEmail, type EmailBody } from '@/lib/email';

const KINDS: Kind[] = ['date', 'destination', 'lodging', 'round'];
const SINGLE_WINNER: Kind[] = ['date', 'destination', 'lodging'];
const TAB: Record<Kind, string> = { date: 'vote', destination: 'vote', lodging: 'stay', round: 'golf' };
const NUDGE_HOURS = 4;

/** How an option reads in a notification: "Mar 25–28", "Myrtle Beach, SC", "True Blue Golf Club at 8:30 AM". */
function label(kind: Kind, d: Record<string, unknown>, trip: Trip): string {
  if (kind === 'date') return rangeLabel(String(d.start), nightsOf(trip, d as unknown as DateData));
  if (kind === 'round') return `${d.course} at ${d.time}`;
  return String(d.name || '');
}
const first = (n: string) => n.split(/\s+/)[0];
const MAX_OPTIONS = 60;

const coord = (v: unknown, max: number) => { const n = Number(v); return Number.isFinite(n) && n !== 0 && Math.abs(n) <= max ? Math.round(n * 1e5) / 1e5 : 0; };

/** Put a stay on the map: keep a listing's own location, else look up the address, else the hotel's name. */
async function locateStay(data: Record<string, unknown>, old: Record<string, unknown> | null, tripId: string) {
  if (data.pin === 'listing') return;
  // Same address and name as before: keep where it was found.
  if (old && old.lat && (old.where || '') === (data.where || '') && old.name === data.name) {
    for (const k of ['lat', 'lon', 'pin']) if (old[k] !== undefined) data[k] = old[k];
    return;
  }
  const { data: dests } = await db().from('options').select('id,data,locked').eq('trip_id', tripId).eq('kind', 'destination');
  const dest = (dests || []).find((x) => x.id === data.dest) || (dests || []).find((x) => x.locked) || (dests || [])[0];
  const name = String((dest?.data as { name?: string } | undefined)?.name || '');
  if (!name) return;
  const center = await geocode(name);
  if (!center) return;
  const town = name.split(',')[0];
  const where = String(data.where || '');
  // Nominatim asks for one search a second; at most three here.
  const pause = () => new Promise((r) => setTimeout(r, 1000));
  let at = where ? await findStay(where, center) : null;
  if (!at && where) { await pause(); at = await findStay(`${where}, ${town}`, center); }
  if (!at) { if (where) await pause(); at = await findStay(String(data.name || ''), center, true); }
  if (at) Object.assign(data, { lat: at.lat, lon: at.lon, pin: data.where ? 'address' : 'name' });
}

/** A destination option id that a stay or round belongs to. */
const placeId = (v: unknown) => { const x = str(v, 40); return /^[0-9a-f-]{36}$/i.test(x) ? x : ''; };

function url(v: unknown): string {
  const s = str(v, 500);
  return /^https?:\/\//i.test(s) ? s : '';
}

function cleanData(kind: Kind, raw: unknown, trip: Trip): Record<string, unknown> {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (kind) {
    case 'date': {
      const start = str(d.start, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) throw new HttpError(400, 'Pick an arrival date.');
      const nights = int(d.nights, 0, 14, 0);
      return nights ? { start, nights } : { start };
    }
    case 'destination': {
      const name = str(d.name, 80);
      if (!name) throw new HttpError(400, 'Enter a destination.');
      // Up to 4 airports; `airport` stays as the first one for older code paths.
      const list = (Array.isArray(d.airports) ? d.airports : [d.airport])
        .map((a) => airport(a)).filter((a, i, arr) => a.length === 3 && arr.indexOf(a) === i).slice(0, 4);
      return { name, airport: list[0] || '', airports: list };
    }
    case 'lodging': {
      const name = str(d.name, 100);
      if (!name && !url(d.url)) throw new HttpError(400, 'Enter a name or paste a listing link.');
      return {
        ...(placeId(d.dest) ? { dest: placeId(d.dest) } : {}),
        ...(str(d.where, 120) ? { where: str(d.where, 120) } : {}),
        // Coordinates only come from a pasted listing; the server looks up the rest.
        ...(d.pin === 'listing' && coord(d.lat, 90) && coord(d.lon, 180) ? { lat: coord(d.lat, 90), lon: coord(d.lon, 180), pin: 'listing' } : {}),
        name: name || 'Listing',
        url: url(d.url),
        image: url(d.image),
        total: int(d.total, 0, 1000000, 0),
        bedrooms: int(d.bedrooms, 0, 40, 0),
        beds: int(d.beds, 0, 80, 0),
        ...(d.booked === true ? { booked: true } : {}),
        ...(str(d.owner, 40) ? { owner: str(d.owner, 40) } : {}),
      };
    }
    case 'round': {
      const course = str(d.course, 100);
      if (!course) throw new HttpError(400, 'Enter the course name.');
      return {
        ...(placeId(d.dest) ? { dest: placeId(d.dest) } : {}),
        course,
        day: int(d.day, 1, 15, 1),
        time: str(d.time, 12) || 'TBD',
        fee: int(d.fee, 0, 5000, 0),
        booked: d.booked === true,
        ...(str(d.owner, 40) ? { owner: str(d.owner, 40) } : {}),
        checked: str(d.checked, 24),
        // When the price was checked and which day of the week it was for (0 = Sunday, -1 = unknown).
        // These feed the shared greens-fee ranges other trips see.
        checkedAt: /^\d{4}-\d{2}-\d{2}T/.test(str(d.checkedAt, 30)) ? str(d.checkedAt, 30) : '',
        weekday: int(d.weekday, -1, 6, -1),
        url: url(d.url),
        ...(Array.isArray(d.groups) ? { groups: cleanGroups(d.groups) } : {}),
        ...(typeof d.fromTemplate === 'string' && d.fromTemplate ? { fromTemplate: str(d.fromTemplate, 60) } : {}),
        ...(d.estimate === true ? { estimate: true } : {}),
        // Picked from the course database.
        ...(/^[0-9a-f-]{36}$/i.test(str(d.courseId, 40)) ? {
          courseId: str(d.courseId, 40),
          lat: Number.isFinite(Number(d.lat)) ? Math.max(-90, Math.min(90, Number(d.lat))) : undefined,
          lon: Number.isFinite(Number(d.lon)) ? Math.max(-180, Math.min(180, Number(d.lon))) : undefined,
          access: ['public', 'semi-private', 'private', 'resort', 'municipal'].includes(String(d.access)) ? String(d.access) : '',
          where: str(d.where, 80),
        } : {}),
      };
    }
  }
}

/** Pairings: up to 12 groups of up to 6 member ids; nobody in two groups. */
function cleanGroups(raw: unknown[]): string[][] {
  const seen = new Set<string>();
  return raw.slice(0, 12).map((g) => (Array.isArray(g) ? g : []).map((id) => str(id, 40)).filter((id) => id && !seen.has(id) && seen.add(id)).slice(0, 6)).filter((g) => g.length);
}

async function optionFor(tripId: string, id: unknown) {
  const { data, error } = await db().from('options').select('id,kind,created_by,locked,data').eq('trip_id', tripId).eq('id', str(id, 40)).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'That option was removed. Pull down to refresh.');
  return data as { id: string; kind: Kind; created_by: string | null; locked: boolean; data: Record<string, unknown> };
}
function mustOrganize(me: Member) {
  if (!me.is_organizer) throw new HttpError(403, 'Only the organizer can do that.');
}

export function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const trip = await tripByCode(code);
    const me = await memberFromRequest(req, trip.id, true);
    const b = await body(req);
    // Notifications to send after the response goes out: [who, message, quiet minutes].
    const pings: [string[] | 'others', PushMessage, number][] = [];
    // Emails to send after the response (people with an account and trip emails on).
    const emails: [string[] | 'others', EmailBody][] = [];
    const link = (tab: string) => `${APP_URL}/t/${trip.code}#${tab}`;
    const url = (tab: string) => `/t/${trip.code}#${tab}`;

    switch (b.type) {
      case 'vote': {
        const opt = await optionFor(trip.id, b.optionId);
        if (b.value === null) {
          const r = await db().from('votes').delete().eq('option_id', opt.id).eq('member_id', me.id);
          if (r.error) throw r.error;
        } else {
          if (!['yes', 'maybe', 'no'].includes(String(b.value))) throw new HttpError(400, 'Vote yes, maybe or no.');
          const r = await db().from('votes').upsert({ option_id: opt.id, member_id: me.id, value: b.value, updated_at: new Date().toISOString() });
          if (r.error) throw r.error;
        }
        break;
      }
      case 'add_option': {
        const kind = b.kind as Kind;
        if (!KINDS.includes(kind)) throw new HttpError(400, 'Unknown option type.');
        if (kind === 'date' || kind === 'destination') throw new HttpError(400, 'The organizer sets where and when now. Update the app and try again.');
        const { count } = await db().from('options').select('id', { count: 'exact', head: true }).eq('trip_id', trip.id).eq('kind', kind);
        if ((count || 0) >= MAX_OPTIONS) throw new HttpError(400, 'This list is full. Remove an option first.');
        const data = cleanData(kind, b.data, trip);
        if (kind === 'lodging') await locateStay(data, null, trip.id);
        const { data: row, error } = await db().from('options').insert({ trip_id: trip.id, kind, data, created_by: me.id }).select('id').single();
        if (error) throw error;
        // Adding something counts as a yes from the person who suggested it.
        await db().from('votes').upsert({ option_id: row.id, member_id: me.id, value: 'yes' });
        pings.push(['others', { title: trip.name, body: `${first(me.name)} suggested ${label(kind, data, trip)}. Are you in?`, url: url(TAB[kind]), tag: `new-${kind}` }, 15]);
        break;
      }
      case 'set_plan': {
        // The organizer decides where and when; nobody votes on them. One locked option of each kind:
        // editing it keeps its id, so the stays and rounds tied to the place stay with it.
        mustOrganize(me);
        const kind = b.kind === 'date' ? 'date' : b.kind === 'destination' ? 'destination' : null;
        if (!kind) throw new HttpError(400, 'Set where or when?');
        const data = b.data ? cleanData(kind, b.data, trip) : null;
        const useId = str(b.optionId, 40);
        if (!data && !useId) throw new HttpError(400, kind === 'date' ? 'Pick the dates.' : 'Pick the place.');
        const { data: rows } = await db().from('options').select('id,locked,data').eq('trip_id', trip.id).eq('kind', kind);
        const current = (rows || []).find((o) => o.locked) || (useId ? (rows || []).find((o) => o.id === useId) : null);
        let id: string;
        if (current) {
          id = current.id;
          const r = await db().from('options').update(data ? { data, locked: true } : { locked: true }).eq('id', id);
          if (r.error) throw r.error;
        } else {
          const { data: row, error } = await db().from('options').insert({ trip_id: trip.id, kind, data, created_by: me.id, locked: true }).select('id').single();
          if (error) throw error;
          id = row.id;
        }
        // Earlier suggestions of this kind are gone; for places, so are their own stays and rounds.
        const others = (rows || []).filter((o) => o.id !== id).map((o) => o.id);
        if (others.length) {
          const r = await db().from('options').delete().in('id', others);
          if (r.error) throw r.error;
          if (kind === 'destination') await db().from('options').delete().eq('trip_id', trip.id).in('kind', ['lodging', 'round']).in('data->>dest', others).eq('locked', false);
        }
        if (trip.deadlines?.[kind]) {
          const next = { ...trip.deadlines };
          delete next[kind];
          await db().from('trips').update({ deadlines: next }).eq('id', trip.id);
        }
        const { data: saved } = await db().from('options').select('data').eq('id', id).single();
        const what = label(kind, (saved?.data || data || {}) as Record<string, unknown>, trip);
        const text = kind === 'date' ? `The dates are set: ${what}.` : `The trip is going to ${what}.`;
        pings.push(['others', { title: trip.name, body: text, url: url('trip'), tag: `plan-${kind}` }, 0]);
        if (await firstIn(`planmail:${trip.id}:${kind}`, 30)) {
          emails.push(['others', { subject: `${trip.name}: ${text}`, heading: text, lines: [`${first(me.name)} set it for ${trip.name}.`, 'Time to look at flights.'], button: { label: 'Open the trip', url: link('trip') } }]);
        }
        break;
      }
      case 'add_idea_rounds': {
        // Every round from a trip idea at once, as suggestions with my yes. Skips courses already on the list.
        const tpl = await ideaBySlug(str(b.slug, 60));
        if (!tpl) throw new HttpError(404, 'That trip idea isn’t available.');
        const { data: existing } = await db().from('options').select('data').eq('trip_id', trip.id).eq('kind', 'round');
        const forPlace = placeId(b.dest);
        const have = new Set((existing || []).filter((o) => { const p = (o.data as { dest?: string }).dest; return !forPlace || !p || p === forPlace; }).map((o) => String((o.data as { course?: string }).course || '').toLowerCase()));
        const days = nightsOf(trip) + 1;
        const fresh = tpl.rounds.filter((r) => !have.has(r.course.toLowerCase())).slice(0, Math.max(0, MAX_OPTIONS - (existing?.length || 0)));
        if (!fresh.length) throw new HttpError(400, 'Those courses are already on the list.');
        const rows = fresh.map((r) => ({
          trip_id: trip.id, kind: 'round', created_by: me.id,
          data: {
            course: r.course, day: Math.min(r.day, days), time: r.time, fee: typicalFee(r.fee), booked: false,
            checked: r.fee.verified ? `${r.fee.asOf} (trip idea)` : 'estimate (trip idea)', checkedAt: '', weekday: -1,
            url: r.url || '', fromTemplate: tpl.slug, ...(placeId(b.dest) ? { dest: placeId(b.dest) } : {}), ...(r.courseId ? { courseId: r.courseId } : {}),
          },
        }));
        const { data: added, error } = await db().from('options').insert(rows).select('id');
        if (error) throw error;
        if (added?.length) await db().from('votes').insert(added.map((o) => ({ option_id: o.id, member_id: me.id, value: 'yes' })));
        pings.push(['others', { title: trip.name, body: `${first(me.name)} suggested ${fresh.length} rounds from the ${tpl.name} trip idea. Are you in?`, url: url('golf'), tag: 'new-round' }, 15]);
        break;
      }
      case 'update_option': {
        const opt = await optionFor(trip.id, b.optionId);
        if (opt.created_by !== me.id && !me.is_organizer) throw new HttpError(403, 'Only the person who added this or the organizer can edit it.');
        const data = cleanData(opt.kind, b.data, trip);
        // Editing a round's course or time keeps its pairings, and editing a place keeps who's booking it.
        if (opt.kind === 'round' && !('groups' in data) && Array.isArray(opt.data.groups)) data.groups = opt.data.groups;
        const raw = (b.data && typeof b.data === 'object' ? b.data : {}) as Record<string, unknown>;
        for (const k of ['owner', 'booked', 'confirmation', 'rooms', 'dest', 'notes', 'bookBy'] as const) if (!(k in raw) && opt.data[k] !== undefined) data[k] = opt.data[k];
        if ('dest' in raw && !data.dest) delete data.dest;
        if (opt.kind === 'lodging') await locateStay(data, opt.data, trip.id);
        const r = await db().from('options').update({ data }).eq('id', opt.id);
        if (r.error) throw r.error;
        break;
      }
      case 'delete_option': {
        const opt = await optionFor(trip.id, b.optionId);
        if (opt.created_by !== me.id && !me.is_organizer) throw new HttpError(403, 'Only the person who added this or the organizer can remove it.');
        const r = await db().from('options').delete().eq('id', opt.id);
        if (r.error) throw r.error;
        // A place's own stays and rounds go with it.
        if (opt.kind === 'destination') await db().from('options').delete().eq('trip_id', trip.id).in('kind', ['lodging', 'round']).eq('data->>dest', opt.id).eq('locked', false);
        break;
      }
      case 'lock':
      case 'unlock': {
        mustOrganize(me);
        const opt = await optionFor(trip.id, b.optionId);
        const lock = b.type === 'lock';
        if (lock && opt.kind === 'lodging') {
          // One stay per place: each destination keeps its own pick until the group chooses the place.
          const dest = placeId(opt.data.dest);
          const q = db().from('options').update({ locked: false }).eq('trip_id', trip.id).eq('kind', 'lodging');
          const r = await (dest ? q.eq('data->>dest', dest) : q.is('data->>dest', null));
          if (r.error) throw r.error;
        } else if (lock && SINGLE_WINNER.includes(opt.kind)) {
          const r = await db().from('options').update({ locked: false }).eq('trip_id', trip.id).eq('kind', opt.kind);
          if (r.error) throw r.error;
        }
        const r = await db().from('options').update({ locked: lock }).eq('id', opt.id);
        if (r.error) throw r.error;
        if (lock && trip.deadlines?.[opt.kind as DeadlineKind]) {
          const next = { ...trip.deadlines };
          delete next[opt.kind as DeadlineKind];
          await db().from('trips').update({ deadlines: next }).eq('id', trip.id);
        }
        if (lock) {
          const what = label(opt.kind, opt.data, trip);
          const text = opt.kind === 'round' ? `${what} is in the plan.` : opt.kind === 'lodging' ? `You’re staying at ${what}.` : `${what} is locked in.`;
          pings.push(['others', { title: trip.name, body: text, url: url(TAB[opt.kind]), tag: `lock-${opt.kind}` }, 0]);
          // One email per decision type per 30 minutes, so locking and unlocking doesn't flood inboxes.
          if (SINGLE_WINNER.includes(opt.kind) && await firstIn(`lockmail:${trip.id}:${opt.kind}`, 30)) {
            const next = opt.kind === 'date' || opt.kind === 'destination' ? 'Time to look at flights.' : 'Check the cost per person on the trip’s Home tab.';
            emails.push(['others', { subject: `${trip.name}: ${text}`, heading: text, lines: [`${first(me.name)} locked it in for ${trip.name}.`, next], button: { label: 'Open the trip', url: link(TAB[opt.kind]) } }]);
          }
        }
        break;
      }
      case 'nudge': {
        mustOrganize(me);
        const { data: t } = await db().from('trips').select('last_nudge').eq('id', trip.id).single();
        if (t?.last_nudge && Date.now() - Date.parse(t.last_nudge) < NUDGE_HOURS * 3600000) {
          throw new HttpError(429, `You nudged the group recently. You can nudge again ${NUDGE_HOURS} hours after the last one.`);
        }
        const state = await loadState(trip, null);
        const waiting: string[] = [];
        for (const m of state.members) {
          if (m.id === me.id) continue;
          const open = openVotes({ ...state, meId: m.id });
          const n = open.date + open.destination + open.lodging + open.round;
          if (n > 0) {
            waiting.push(m.id);
            const body = `${first(me.name)} is waiting on you: ${n} thing${n > 1 ? 's' : ''} to vote on.`;
            pings.push([[m.id], { title: trip.name, body, url: url('trip'), tag: 'nudge' }, 0]);
            emails.push([[m.id], { subject: `${trip.name}: your vote is needed`, heading: body, lines: [`Open ${trip.name} and tap in, maybe or out on each option. It takes a minute.`], button: { label: 'Vote now', url: link('trip') } }]);
          }
        }
        if (!waiting.length) throw new HttpError(400, 'Everyone has voted on everything. Nothing to nudge.');
        await db().from('trips').update({ last_nudge: new Date().toISOString() }).eq('id', trip.id);
        if (pings.length) {
          const subs = await db().from('push_subs').select('member_id').eq('trip_id', trip.id).in('member_id', waiting);
          const reachable = new Set((subs.data || []).map((x) => x.member_id)).size;
          const emailed = await emailableCount(waiting);
          after(async () => {
            for (const [who, msg, quiet] of pings) await notify(trip.id, who as string[], msg, quiet);
            for (const [who, e] of emails) await emailMembers(who as string[], e);
          });
          return Response.json({ ok: true, waiting: waiting.length, reachable, emailed });
        }
        break;
      }
      case 'email_plan': {
        mustOrganize(me);
        await rateLimit(`plan:${trip.id}`, 3, 24 * 60, 'The plan was emailed a few times today already. Try again tomorrow.');
        const state = await loadState(trip, null);
        const sent = await emailMembers(state.members.map((m) => m.id), (id) => planEmail(state, id));
        return Response.json({ ok: true, sent, of: state.members.length });
      }
      case 'share_idea': {
        // Share the trip as a trip idea for other groups: destination, courses, tee times and prices. No names.
        mustOrganize(me);
        const state = await loadState(trip, null);
        const date = state.options.find((o) => o.kind === 'date' && o.locked);
        const dest = state.options.find((o) => o.kind === 'destination' && o.locked);
        const rounds = state.options.filter((o) => o.kind === 'round' && o.locked);
        if (!date || !dest || rounds.length < 2) throw new HttpError(400, 'Lock the dates and destination and put at least 2 rounds in the plan first.');
        const dd = date.data as { start: string; nights?: number }, de = dest.data as { name: string; airport?: string; airports?: string[] };
        const nights = dd.nights || trip.nights;
        const stay = state.options.find((o) => o.kind === 'lodging' && o.locked);
        const total = stay ? Number((stay.data as { total?: number }).total) || 0 : 0;
        const start = new Date(`${dd.start}T12:00:00`);
        const idea = {
          destination: str(de.name, 80),
          airports: (de.airports?.length ? de.airports : de.airport ? [de.airport] : []).slice(0, 4),
          nights,
          month: start.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
          group: state.members.length,
          rounds: rounds.map((o) => o.data as Record<string, unknown>).sort((a, b) => Number(a.day) - Number(b.day)).slice(0, 12).map((r) => ({
            day: int(r.day, 1, 15, 1), time: str(r.time, 12), course: str(r.course, 100), fee: int(r.fee, 0, 5000, 0),
            ...(typeof r.courseId === 'string' ? { courseId: r.courseId } : {}),
            ...(typeof r.access === 'string' && r.access ? { access: r.access } : {}),
          })),
          lodgingPerNight: total && state.members.length ? Math.round(total / state.members.length / nights) : 0,
        };
        const r = await db().from('trip_ideas').upsert({ trip_id: trip.id, data: idea }, { onConflict: 'trip_id' }).select('id').single();
        if (r.error) throw r.error;
        return Response.json({ ok: true, id: r.data.id });
      }
      case 'unshare_idea': {
        mustOrganize(me);
        const r = await db().from('trip_ideas').delete().eq('trip_id', trip.id);
        if (r.error) throw r.error;
        break;
      }
      case 'cup': {
        // The Cup: two teams (drafted or random), match-play matches per round, and results.
        const { data: everyone } = await db().from('members').select('id,name').eq('trip_id', trip.id);
        const ids = new Set((everyone || []).map((m) => m.id));
        const nameOf = (id: string) => first((everyone || []).find((m) => m.id === id)?.name || '');
        const op = str(b.op, 12);
        let cup = (trip.cup || null) as Cup | null;
        if (cup) cup = { ...cup, teams: cup.teams.map((t) => ({ ...t, members: t.members.filter((id) => ids.has(id)) })) as Cup['teams'] };
        const onTeam = (id: string) => (cup ? cup.teams.findIndex((t) => t.members.includes(id)) : -1);
        let saved = false;
        if (op === 'setup' && b.mode === 'duel') {
          // Two people, one on one: each is their own side, and every match goes on the record.
          mustOrganize(me);
          const two = (Array.isArray(b.players) ? b.players : []).map(String);
          if (two.length !== 2 || two[0] === two[1] || !two.every((c) => ids.has(c))) throw new HttpError(400, 'Pick the two players.');
          const split = [18, 9, 6].includes(Number(b.split)) ? Number(b.split) : 18;
          const teams = two.map((c) => ({ name: nameOf(c), captain: c, members: [c] })) as Cup['teams'];
          const hcp: Record<string, number> = {};
          const given = (b.hcp && typeof b.hcp === 'object' ? b.hcp : {}) as Record<string, unknown>;
          for (const id of two) { const n = Number(given[id]); if (given[id] !== '' && given[id] != null && Number.isFinite(n)) hcp[id] = Math.max(-10, Math.min(54, Math.round(n))); }
          cup = { name: str(b.name, 40) || `${nameOf(two[0])} vs ${nameOf(two[1])}`, teams, drafting: false, matches: [], sitting: {}, duel: true, split, hcp, net: Object.keys(hcp).length === 2 && b.net !== false };
          pings.push(['others', { title: trip.name, body: `${cup.name} is on. Every ${split === 18 ? 'round' : `${split} holes`} is a match.`, url: url('cup'), tag: 'cup' }, 0]);
        } else if (op === 'setup') {
          mustOrganize(me);
          const caps = (Array.isArray(b.captains) ? b.captains : []).map(String);
          if (caps.length !== 2 || caps[0] === caps[1] || !caps.every((c) => ids.has(c))) throw new HttpError(400, 'Pick two different captains.');
          const names = (Array.isArray(b.teamNames) ? b.teamNames : []).map((x) => str(x, 30));
          const teams = caps.map((c, i) => ({ name: names[i] || `Team ${nameOf(c)}`, captain: c, members: [c] })) as Cup['teams'];
          const random = b.mode === 'random';
          if (random) {
            const rest = seededShuffle([...ids].filter((id) => !caps.includes(id)), Date.now() % 100000);
            rest.forEach((id, i) => teams[([0, 1, 1, 0] as const)[i % 4]].members.push(id));
          }
          cup = { name: str(b.name, 40) || `${trip.name} Cup`, teams, drafting: !random, matches: [], sitting: {} };
          pings.push(['others', { title: trip.name, body: random ? `The teams are set for the ${cup.name}. See whose side you’re on.` : `${cup.name}: ${nameOf(caps[0])} and ${nameOf(caps[1])} are captains. The draft is on.`, url: url('cup'), tag: 'cup' }, 0]);
        } else {
          if (!cup) throw new HttpError(400, 'Set up the cup first.');
          if (op === 'pick') {
            const who = str(b.member, 40);
            const turn = draftTurn(cup);
            if (!cup.drafting) throw new HttpError(400, 'The draft is over.');
            if (me.id !== cup.teams[turn].captain && !me.is_organizer) throw new HttpError(403, `It’s ${nameOf(cup.teams[turn].captain)}’s pick.`);
            if (!ids.has(who) || onTeam(who) >= 0) throw new HttpError(400, 'That player is already on a team.');
            cup.teams[turn].members.push(who);
            if ([...ids].every((id) => onTeam(id) >= 0)) cup.drafting = false;
            pings.push(['others', { title: cup.name, body: `${cup.teams[turn].name} drafted ${nameOf(who)}.`, url: url('cup'), tag: 'cup-draft' }, 0]);
          } else if (op === 'move') {
            mustOrganize(me);
            const who = str(b.member, 40), to = int(b.team, 0, 1, 0);
            if (!ids.has(who)) throw new HttpError(400, 'That person isn’t on the trip.');
            if (cup.teams.some((t) => t.captain === who) && onTeam(who) !== to) throw new HttpError(400, 'Captains stay with their team.');
            cup.teams.forEach((t) => { t.members = t.members.filter((id) => id !== who); });
            cup.teams[to].members.push(who);
            if ([...ids].every((id) => onTeam(id) >= 0)) cup.drafting = false;
          } else if (op === 'matches') {
            mustOrganize(me);
            const roundId = str(b.round, 40);
            const { data: round } = await db().from('options').select('id,data,locked').eq('id', roundId).eq('trip_id', trip.id).eq('kind', 'round').maybeSingle();
            if (!round || !round.locked) throw new HttpError(400, 'Add the round to the plan first.');
            const format = (cup.duel ? 'singles' : Object.keys(CUP_FORMATS).includes(String(b.format)) ? b.format : 'scramble') as CupFormat;
            const holes = Number(b.holes) === 9 ? 9 : 18;
            // Each match can be the whole round or a piece of it: 9 holes, 6 holes, any length from 3 up.
            const split = Math.min(holes, Math.max(3, int(b.split, 3, 18, holes)));
            if (cup.matches.some((m) => m.round === roundId && m.result) && b.force !== true) throw new HttpError(409, 'Results are already in for this round. Clear them first.');
            const built = buildMatches(cup, roundId, format, holes, Number(b.seed) || Date.now() % 100000, split);
            if (!built.matches.length) throw new HttpError(400, `Each team needs at least ${CUP_FORMATS[format].per} players for ${CUP_FORMATS[format].label.toLowerCase()}.`);
            cup.matches = [...cup.matches.filter((m) => m.round !== roundId), ...built.matches];
            cup.sitting = { ...(cup.sitting || {}), [roundId]: built.sitting };
            // The matches are the tee-time groups.
            await db().from('options').update({ data: { ...(round.data as object), groups: groupsFromMatches(built.matches, built.sitting) } }).eq('id', roundId);
            const each = split < holes ? `${Math.ceil(holes / split)} matches of ${split} holes` : `${holes} holes`;
            pings.push(['others', { title: cup.name, body: `Matches are set for ${String((round.data as { course?: string }).course)}: ${cup.duel ? each : `${CUP_FORMATS[format].label.toLowerCase()}, ${each}`}.`, url: url('cup'), tag: 'cup' }, 0]);
          } else if (op === 'clear_round') {
            mustOrganize(me);
            const roundId = str(b.round, 40);
            cup.matches = cup.matches.filter((m) => m.round !== roundId);
            if (cup.sitting) delete cup.sitting[roundId];
          } else if (op === 'result' || op === 'hole' || op === 'clear_match') {
            // Without the Trip Pass, only the first round of matches scores (a free taste of the cup).
            const pi = passInfo(trip);
            if (pi && !pi.unlocked && op !== 'clear_match') {
              const { data: rounds } = await db().from('options').select('id,data').eq('trip_id', trip.id).eq('kind', 'round');
              const free = freeCupRound(cup, (rounds || []) as { id: string; data: { day: number; time: string } }[]);
              const target = cup.matches.find((x) => x.id === str(b.match, 60));
              if (target && target.round !== free) throw new HttpError(402, 'Scoring this round is part of the Trip Pass. The first round is free; unlock the rest on Home.');
            }
            // Scores come in from several phones at once. Save only if nobody changed the cup since we read it;
            // otherwise read it again and re-apply this score (a few tries).
            let fresh: Cup = cup;
            for (let attempt = 0; ; attempt++) {
              const v = fresh.v || 0;
              const m = fresh.matches.find((x) => x.id === str(b.match, 60));
              if (!m) throw new HttpError(404, 'That match isn’t in the cup anymore.');
              const before = cupScore(fresh);
              const wasDone = m.result || null;
              if (op === 'hole' && !(int(b.hole, 1, m.holes, 0) > 0)) throw new HttpError(400, 'Which hole?');
              applyScore(m, { op, hole: b.hole, winner: b.winner, result: b.result, margin: str(b.margin, 8) });
              fresh.v = v + 1;
              const base = db().from('trips').update({ cup: fresh }).eq('id', trip.id);
              const { data: saved, error: saveErr } = await (v ? base.eq('cup->>v', String(v)) : base.is('cup->v', null)).select('id');
              if (saveErr) {
                if (/cup/.test(saveErr.message)) throw new HttpError(503, 'The cup needs a quick database update. The app owner has been told.');
                throw saveErr;
              }
              if (saved && saved.length) {
                const after = cupScore(fresh);
                if (m.result && m.result !== wasDone) {
                  const side = (x: string[]) => x.map(nameOf).join(' & ');
                  const text = m.result === 'half' ? `${side(m.a)} and ${side(m.b)} halved their match.` : `${side(m.result === 'a' ? m.a : m.b)} beat ${side(m.result === 'a' ? m.b : m.a)}${m.margin ? `, ${m.margin}` : ''}.`;
                  const won = [after.a, after.b].findIndex((x, i) => x >= after.toWin && [before.a, before.b][i] < before.toWin);
                  pings.push(['others', { title: fresh.name, body: won >= 0 ? `${fresh.teams[won].name} wins the ${fresh.name}! ${pts(after.a)}–${pts(after.b)}.` : `${text} ${fresh.teams[0].name} ${pts(after.a)}, ${fresh.teams[1].name} ${pts(after.b)}.`, url: url('cup'), tag: 'cup-result' }, 0]);
                }
                break;
              }
              if (attempt >= 4) throw new HttpError(409, 'Lots of scores coming in at once. Tap that hole again.');
              const { data: row } = await db().from('trips').select('cup').eq('id', trip.id).single();
              if (!row?.cup) throw new HttpError(400, 'The cup was deleted.');
              fresh = row.cup as Cup;
            }
            saved = true;
          } else if (op === 'hcp') {
            // Handicaps: the organizer sets anyone's; everyone else can set their own.
            const vals = (b.values && typeof b.values === 'object' ? b.values : {}) as Record<string, unknown>;
            const hcp = { ...(cup.hcp || {}) };
            for (const [id, v] of Object.entries(vals)) {
              if (!ids.has(id)) continue;
              if (id !== me.id && !me.is_organizer) throw new HttpError(403, 'You can only set your own handicap.');
              const n = Number(v);
              if (v === '' || v === null || !Number.isFinite(n)) delete hcp[id];
              else hcp[id] = Math.max(-10, Math.min(54, Math.round(n)));
            }
            cup.hcp = hcp;
            if (typeof b.net === 'boolean') { mustOrganize(me); cup.net = b.net; }
          } else if (op === 'si') {
            // A course's stroke index (each hole's difficulty rank), from its scorecard. Empty resets it.
            const round = str(b.round, 40);
            const list = Array.isArray(b.si) ? b.si.map(Number) : [];
            const ok = list.length === 18 && new Set(list).size === 18 && list.every((x) => Number.isInteger(x) && x >= 1 && x <= 18);
            if (list.length && !ok) throw new HttpError(400, 'Enter each number 1 to 18 once, in hole order.');
            cup.si = { ...(cup.si || {}) };
            if (ok) cup.si[round] = list; else delete cup.si[round];
          } else if (op === 'delete') {
            mustOrganize(me);
            cup = null;
          } else throw new HttpError(400, 'Unknown cup change.');
        }
        if (cup) cup.v = (cup.v || 0) + 1;
        const r = saved ? { error: null } : await db().from('trips').update({ cup }).eq('id', trip.id);
        if (r.error) {
          if (/cup/.test(r.error.message)) {
            await logError('server', 'Run supabase/008_cup.sql: trips.cup is missing', `/t/${trip.code}`);
            throw new HttpError(503, 'The cup needs a quick database update. The app owner has been told.');
          }
          throw r.error;
        }
        break;
      }
      case 'rooms': {
        // Who sleeps where in the locked stay. Anyone can move themselves; the organizer can auto-assign or clear.
        const roomState = await loadState(trip, null);
        const stay = lockedOf<LodgingData>(roomState, 'lodging');
        if (!stay) throw new HttpError(400, 'Lock in a place to stay first.');
        const d = stay.data as LodgingData;
        const n = Math.min(20, Math.max(1, d.bedrooms || 1));
        const { data: everyone } = await db().from('members').select('id,name,bed').eq('trip_id', trip.id);
        const ids = new Set((everyone || []).map((m) => m.id));
        let rooms: string[][] = Array.from({ length: n }, (_, i) => (d.rooms?.[i] || []).filter((id) => ids.has(id)));
        const op = str(b.op, 10);
        if (op === 'auto' || op === 'clear') {
          mustOrganize(me);
          rooms = op === 'auto' ? autoRooms((everyone || []) as Member[], n) : Array.from({ length: n }, () => []);
        } else if (op === 'move') {
          const to = int(b.room, -1, n - 1, -1);
          rooms = rooms.map((r) => r.filter((id) => id !== me.id));
          if (to >= 0) rooms[to].push(me.id);
        } else throw new HttpError(400, 'Unknown rooms change.');
        const r = await db().from('options').update({ data: { ...d, rooms } }).eq('id', stay.id);
        if (r.error) throw r.error;
        if (op === 'auto') pings.push(['others', { title: trip.name, body: `${first(me.name)} assigned rooms at ${d.name}. See where you’re sleeping.`, url: url('stay'), tag: 'rooms' }, 0]);
        break;
      }
      case 'round_note': {
        // Notes on a round, and when its tee times open (for reminders). Anyone on the trip can edit.
        const opt = await optionFor(trip.id, b.optionId);
        if (opt.kind !== 'round') throw new HttpError(400, 'Notes go on rounds.');
        const next = { ...opt.data } as Record<string, unknown>;
        if ('notes' in b) { const n = String(b.notes ?? '').replace(/\r/g, '').trim().slice(0, 600); if (n) next.notes = n; else delete next.notes; }
        if ('bookBy' in b) {
          const bb = b.bookBy as { days?: unknown; at?: unknown } | null;
          const days = bb ? Math.round(Number(bb.days)) : NaN;
          if (bb && Number.isFinite(days) && days >= 0 && days <= 365) {
            const at = str(bb.at, 12).toUpperCase().replace(/\s*(AM|PM)$/, ' $1');
            next.bookBy = { days, ...(/^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/.test(at) ? { at } : {}), by: me.id };
          } else delete next.bookBy;
        }
        const r = await db().from('options').update({ data: next }).eq('id', opt.id);
        if (r.error) throw r.error;
        break;
      }
      case 'set_booking': {
        // Who books a locked place or a planned round, and whether it's booked. The organizer assigns;
        // the person assigned (or the organizer) marks it booked.
        const opt = await optionFor(trip.id, b.optionId);
        if (!opt.locked || (opt.kind !== 'lodging' && opt.kind !== 'round')) throw new HttpError(400, 'Lock it in before assigning who books it.');
        const next = { ...opt.data };
        if ('owner' in b) {
          mustOrganize(me);
          const owner = str(b.owner, 40);
          if (owner) {
            const { data: who } = await db().from('members').select('id,name').eq('trip_id', trip.id).eq('id', owner).maybeSingle();
            if (!who) throw new HttpError(400, 'Pick someone on the trip.');
            next.owner = owner;
            if (owner !== me.id) {
              const what = opt.kind === 'round' ? `${opt.data.course} at ${opt.data.time}` : String(opt.data.name || 'the place to stay');
              pings.push([[owner], { title: trip.name, body: `${first(me.name)} asked you to book ${what}.`, url: url(TAB[opt.kind]), tag: `book-${opt.id}` }, 0]);
            }
          } else delete next.owner;
        }
        let paid = 0;
        if ('booked' in b) {
          if (!me.is_organizer && opt.data.owner !== me.id) throw new HttpError(403, 'Only the person booking it or the organizer can mark it booked.');
          next.booked = b.booked === true;
          if (next.booked) {
            // Booking details: the confirmed time (courses often shift it), a confirmation number,
            // and what the booker paid for the group, which goes straight into settle up.
            const conf = str(b.confirmation, 40);
            if (conf) next.confirmation = conf; else delete next.confirmation;
            const time = str(b.time, 12).toUpperCase().replace(/\s*(AM|PM)$/, ' $1');
            if (opt.kind === 'round' && /^(1[0-2]|[1-9]):[0-5]\d (AM|PM)$/.test(time)) next.time = time;
            // The price actually paid per player: it replaces an estimate and becomes a report for other groups.
            const fee = Math.round(Number(b.fee));
            if (opt.kind === 'round' && Number.isFinite(fee) && fee > 0 && fee <= 5000) {
              next.fee = fee;
              delete next.estimate;
              next.checked = new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/Chicago' });
              next.checkedAt = new Date().toISOString();
            }
            paid = Math.round(Number(b.paid) * 100) / 100;
            if (!(paid > 0 && paid < 1000000)) paid = 0;
          }
        }
        const r = await db().from('options').update({ data: next }).eq('id', opt.id);
        if (r.error) throw r.error;
        if (paid) {
          const what = opt.kind === 'round' ? `${opt.data.course} tee times` : String(opt.data.name || 'The stay');
          const payer = str(next.owner, 40) || me.id;
          // Re-marking a booking shouldn't log the same payment twice.
          const { data: dup } = await db().from('expenses').select('id').eq('trip_id', trip.id).eq('paid_by', payer).eq('amount', paid).eq('note', what.slice(0, 80)).limit(1);
          if (!dup?.length) {
            const e = await db().from('expenses').insert({ trip_id: trip.id, paid_by: payer, amount: paid, note: what.slice(0, 80), split_with: [] });
            if (e.error) throw e.error;
          }
        }
        if (next.booked && b.booked === true && !opt.data.booked) {
          const what = opt.kind === 'round' ? `${opt.data.course} at ${next.time}` : String(opt.data.name || 'the place to stay');
          pings.push(['others', { title: trip.name, body: `${first(me.name)} booked ${what}.${paid ? ` Paid ${'$'}${Math.round(paid).toLocaleString('en-US')} for the group; it’s in settle up.` : ''}`, url: url(TAB[opt.kind]), tag: `booked-${opt.id}` }, 0]);
        }
        break;
      }
      case 'update_me': {
        const r = await db().from('members').update({
          name: str(b.name, 60) || me.name,
          airport: airport(b.airport),
          budget: int(b.budget, 0, 100000, me.budget),
          bed: bed(b.bed),
          ...('venmo' in b ? { venmo: payHandle(b.venmo) } : {}),
          ...('cashapp' in b ? { cashapp: payHandle(b.cashapp) } : {}),
        }).eq('id', me.id);
        if (r.error) throw r.error;
        break;
      }
      case 'set_deadline': {
        mustOrganize(me);
        const kind = String(b.kind) as DeadlineKind;
        if (!DEADLINE_KINDS.includes(kind)) throw new HttpError(400, 'Deadlines are for dates, destination and the stay.');
        const next = { ...(trip.deadlines || {}) };
        if (b.at === null || b.at === '') delete next[kind];
        else {
          const at = Date.parse(String(b.at));
          if (!Number.isFinite(at) || at < Date.now() + 30 * 60000 || at > Date.now() + 180 * 864e5) throw new HttpError(400, 'Pick a day between tomorrow and six months from now.');
          next[kind] = new Date(at).toISOString();
          const day = new Date(at).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: str(b.tz, 60) || 'America/Chicago' });
          pings.push(['others', { title: trip.name, body: `Voting on ${DECISION[kind]} closes ${day}. Get your vote in.`, url: url(TAB[kind]), tag: `deadline-${kind}` }, 0]);
        }
        const r = await db().from('trips').update({ deadlines: next }).eq('id', trip.id);
        if (r.error) {
          if (/deadlines/.test(r.error.message)) {
            await logError('server', 'Run supabase/007_deadlines_booked.sql: trips.deadlines is missing', `/t/${trip.code}`);
            throw new HttpError(503, 'Deadlines need a quick database update. The app owner has been told.');
          }
          throw r.error;
        }
        break;
      }
      case 'add_expense': {
        const amount = Math.round(Number(b.amount) * 100) / 100;
        if (!(amount > 0 && amount < 1000000)) throw new HttpError(400, 'Enter the amount paid.');
        const { data: everyone } = await db().from('members').select('id').eq('trip_id', trip.id);
        const ids = new Set((everyone || []).map((m) => m.id));
        const paidBy = ids.has(str(b.paidBy, 40)) ? str(b.paidBy, 40) : me.id;
        const split = (Array.isArray(b.splitWith) ? b.splitWith : []).map((x) => str(x, 40)).filter((x) => ids.has(x));
        const { count } = await db().from('expenses').select('id', { count: 'exact', head: true }).eq('trip_id', trip.id);
        if ((count || 0) >= 300) throw new HttpError(400, 'This trip has a lot of expenses already.');
        const r = await db().from('expenses').insert({
          trip_id: trip.id, paid_by: paidBy, amount, note: str(b.note, 80),
          split_with: split.length === ids.size ? [] : [...new Set(split)],
        });
        if (r.error) throw r.error;
        break;
      }
      case 'delete_expense': {
        const { data: e } = await db().from('expenses').select('id,paid_by').eq('trip_id', trip.id).eq('id', str(b.expenseId, 40)).maybeSingle();
        if (!e) throw new HttpError(404, 'That expense was already removed.');
        if (e.paid_by !== me.id && !me.is_organizer) throw new HttpError(403, 'Only the person who paid or the organizer can remove it.');
        const r = await db().from('expenses').delete().eq('id', e.id);
        if (r.error) throw r.error;
        break;
      }
      case 'game': {
        // Side games. Anyone on the trip can add one or enter results; whoever added it or the organizer can change or delete it.
        // Results come in from several phones, so save only if nobody else saved since we read (a few tries).
        if (trip.games === undefined) {
          await logError('server', 'Run supabase/010_games.sql: trips.games is missing', `/t/${trip.code}`);
          throw new HttpError(503, 'Side games need a quick database update. The app owner has been told.');
        }
        const op = str(b.op, 12);
        const { data: everyone } = await db().from('members').select('id').eq('trip_id', trip.id);
        const ids = new Set((everyone || []).map((m) => m.id));
        let fresh: Games = trip.games && Array.isArray(trip.games.list) ? trip.games : { v: 0, list: [] };
        for (let attempt = 0; ; attempt++) {
          const v = fresh.v || 0;
          const list: SideGame[] = fresh.list.map((g) => ({ ...g }));
          const id = str(b.id, 40);
          const i = id ? list.findIndex((g) => g.id === id) : -1;
          if (id && i < 0) throw new HttpError(404, 'That game was already removed.');
          const mayEdit = i < 0 || list[i].by === me.id || me.is_organizer;
          if (op === 'delete') {
            if (i < 0) throw new HttpError(400, 'Which game?');
            if (!mayEdit) throw new HttpError(403, 'Only whoever added this game or the organizer can delete it.');
            list.splice(i, 1);
          } else if (op === 'save') {
            if (!mayEdit) throw new HttpError(403, 'Only whoever added this game or the organizer can change it.');
            if (i < 0) requirePass(trip, 'Side games');
            const kind = (['skins', 'ctp', 'long', 'nassau'] as GameKind[]).find((k) => k === b.kind);
            if (!kind) throw new HttpError(400, 'Pick a game.');
            const stake = Math.round(Number(b.stake) * 100) / 100;
            if (!(stake > 0 && stake <= 1000)) throw new HttpError(400, 'Enter the stake.');
            const clean = (x: unknown) => [...new Set((Array.isArray(x) ? x : []).map((y) => str(y, 40)).filter((y) => ids.has(y)))];
            const old = i >= 0 ? list[i] : null;
            const g: SideGame = { id: old?.id || crypto.randomUUID(), kind, round: str(b.round, 60) || null, stake, players: [], by: old?.by || me.id };
            if (kind === 'nassau') {
              const sides = (Array.isArray(b.sides) ? b.sides : []) as unknown[];
              const a = clean(sides[0]), c = clean(sides[1]).filter((x) => !a.includes(x));
              if (!a.length || !c.length) throw new HttpError(400, 'Put at least one player on each side.');
              g.sides = [a, c]; g.players = [...a, ...c];
              g.nassau = old?.kind === 'nassau' ? old.nassau : {};
            } else {
              g.players = clean(b.players);
              if (g.players.length < 2) throw new HttpError(400, 'Pick at least two players.');
              if (kind === 'skins') {
                g.holes = Number(b.holes) === 9 ? 9 : 18;
                g.carry = b.carry !== false;
                g.skins = old?.kind === 'skins' ? (old.skins || []).slice(0, g.holes) : [];
              } else {
                const labels = (Array.isArray(b.prizes) ? b.prizes : []).map((x) => str(x, 24)).filter(Boolean).slice(0, 8);
                if (!labels.length) labels.push(kind === 'ctp' ? 'Closest' : 'Longest');
                g.prizes = labels.map((label, k) => ({ label, winner: old?.kind === kind && old.prizes?.[k]?.winner && g.players.includes(old.prizes[k].winner!) ? old.prizes[k].winner : null }));
              }
            }
            if (i >= 0) list[i] = g;
            else {
              if (list.length >= 40) throw new HttpError(400, 'That’s a lot of side games already.');
              list.push(g);
            }
          } else if (op === 'skin' || op === 'prize' || op === 'bet') {
            if (i < 0) throw new HttpError(400, 'Which game?');
            applyGameScore(list[i], { op, hole: b.hole, index: b.index, bet: b.bet, winner: b.winner, result: b.result });
          } else throw new HttpError(400, 'Unknown game action.');
          const next: Games | null = list.length ? { v: v + 1, list } : null;
          const base = db().from('trips').update({ games: next }).eq('id', trip.id);
          const { data: saved, error: saveErr } = await (v ? base.eq('games->>v', String(v)) : base.is('games->v', null)).select('id');
          if (saveErr) throw saveErr;
          if (saved && saved.length) break;
          if (attempt >= 4) throw new HttpError(409, 'Lots of scores coming in at once. Try that again.');
          const { data: again } = await db().from('trips').select('games').eq('id', trip.id).maybeSingle();
          fresh = (again?.games as Games | null) || { v: 0, list: [] };
        }
        break;
      }
      case 'car': {
        // Rental cars: a total split between who rides in it. Whoever added a car, or the organizer, can change it.
        if (trip.cars === undefined) {
          await logError('server', 'Run supabase/009_cars.sql: trips.cars is missing', `/t/${trip.code}`);
          throw new HttpError(503, 'Rental cars need a quick database update. The app owner has been told.');
        }
        const cars: Car[] = Array.isArray(trip.cars) ? trip.cars.slice() : [];
        const op = str(b.op, 12);
        const id = str(b.id, 40);
        const i = id ? cars.findIndex((c) => c.id === id) : -1;
        if (id && i < 0) throw new HttpError(404, 'That car was already removed.');
        if (i >= 0 && cars[i].by !== me.id && !me.is_organizer && !(op === 'booked' && cars[i].riders.includes(me.id))) {
          throw new HttpError(403, 'Only whoever added this car or the organizer can change it.');
        }
        if (op === 'delete') {
          if (i < 0) throw new HttpError(400, 'Which car?');
          cars.splice(i, 1);
        } else if (op === 'booked') {
          if (i < 0) throw new HttpError(400, 'Which car?');
          const conf = b.booked === true ? str(b.confirmation, 40) : '';
          cars[i] = { ...cars[i], booked: b.booked === true, ...(conf ? { confirmation: conf } : {}) };
          if (!conf || b.booked !== true) delete cars[i].confirmation;
          // Whoever paid for the car: it goes into settle up, split between the riders.
          const paid = b.booked === true ? Math.round(Number(b.paid) * 100) / 100 : 0;
          if (paid > 0 && paid < 100000) {
            const note = `${cars[i].company ? `${cars[i].company} rental car` : 'Rental car'}`.slice(0, 80);
            const { data: dup } = await db().from('expenses').select('id').eq('trip_id', trip.id).eq('paid_by', me.id).eq('amount', paid).eq('note', note).limit(1);
            if (!dup?.length) {
              const e = await db().from('expenses').insert({ trip_id: trip.id, paid_by: me.id, amount: paid, note, split_with: cars[i].riders });
              if (e.error) throw e.error;
            }
          }
        } else {
          const total = Math.round(Number(b.total) * 100) / 100;
          if (!(total > 0 && total < 100000)) throw new HttpError(400, 'Enter the total for the car.');
          const { data: everyone } = await db().from('members').select('id').eq('trip_id', trip.id);
          const ids = new Set((everyone || []).map((m) => m.id));
          const riders = [...new Set((Array.isArray(b.riders) ? b.riders : []).map((x) => str(x, 40)).filter((x) => ids.has(x)))];
          if (!riders.length) throw new HttpError(400, 'Pick who’s riding in it.');
          const car: Car = { id: i >= 0 ? cars[i].id : crypto.randomUUID(), company: str(b.company, 40), total, riders, by: i >= 0 ? cars[i].by : me.id, ...(i >= 0 && cars[i].booked ? { booked: true } : {}) };
          // Everyone rides in one car: picking someone here takes them out of any other.
          for (let j = 0; j < cars.length; j++) if (j !== i) cars[j] = { ...cars[j], riders: cars[j].riders.filter((x) => !riders.includes(x)) };
          if (i >= 0) cars[i] = car;
          else {
            if (cars.length >= 12) throw new HttpError(400, 'That’s a lot of cars already.');
            cars.push(car);
          }
        }
        const r = await db().from('trips').update({ cars: cars.length ? cars : null }).eq('id', trip.id);
        if (r.error) throw r.error;
        break;
      }
      case 'set_flight': {
        const iso = (v: unknown) => { const s = str(v, 25); return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s) ? s : null; };
        const r = await db().from('members').update({
          flight_price: int(b.price, 0, 50000, 0),
          flight_summary: str(b.summary, 160) || null,
          flight_arrive_at: iso(b.arriveAt),
          flight_depart_at: iso(b.departAt),
        }).eq('id', me.id);
        if (r.error) throw r.error;
        // A newly picked flight isn't bought yet. (Ignored before migration 007.)
        if (b.newPick) await db().from('members').update({ flight_booked: false }).eq('id', me.id);
        break;
      }
      case 'clear_flight': {
        const r = await db().from('members').update({ flight_price: null, flight_summary: null, flight_arrive_at: null, flight_depart_at: null }).eq('id', me.id);
        if (r.error) throw r.error;
        await db().from('members').update({ flight_booked: false }).eq('id', me.id);
        break;
      }
      case 'set_flight_booked': {
        // "I booked it": optionally with the confirmation code, what it really cost, and the airline and flights.
        const upd: Record<string, unknown> = { flight_booked: b.booked === true };
        if (b.booked === true) {
          const price = Number(b.price);
          if (Number.isFinite(price) && price > 0 && price <= 50000) upd.flight_price = Math.round(price);
          const summary = str(b.summary, 160);
          if (summary) upd.flight_summary = summary;
        }
        if ('confirmation' in b) {
          const c = await db().from('members').update({ flight_confirmation: str(b.confirmation, 24).toUpperCase() || null }).eq('id', me.id);
          if (c.error && !/flight_confirmation/.test(c.error.message)) throw c.error;
          if (c.error) await logError('server', 'Run supabase/011_flight_confirmation.sql: members.flight_confirmation is missing', `/t/${trip.code}`);
        }
        const r = await db().from('members').update(upd).eq('id', me.id);
        if (r.error) {
          if (/flight_booked/.test(r.error.message)) {
            await logError('server', 'Run supabase/007_deadlines_booked.sql: members.flight_booked is missing', `/t/${trip.code}`);
            throw new HttpError(503, 'This needs a quick database update. The app owner has been told.');
          }
          throw r.error;
        }
        break;
      }
      case 'leave': {
        if (me.is_organizer) throw new HttpError(400, 'Hand the organizer role to someone else before leaving, or delete the trip.');
        const r = await db().from('members').delete().eq('id', me.id);
        if (r.error) throw r.error;
        break;
      }
      case 'make_organizer': {
        mustOrganize(me);
        const id = str(b.memberId, 40);
        const { data: target } = await db().from('members').select('id').eq('trip_id', trip.id).eq('id', id).maybeSingle();
        if (!target || id === me.id) throw new HttpError(400, 'Pick someone else on the trip.');
        const a1 = await db().from('members').update({ is_organizer: true }).eq('id', id);
        if (a1.error) throw a1.error;
        const a2 = await db().from('members').update({ is_organizer: false }).eq('id', me.id);
        if (a2.error) throw a2.error;
        break;
      }
      case 'delete_trip': {
        mustOrganize(me);
        if (str(b.confirm, 80).trim().toLowerCase() !== trip.name.trim().toLowerCase()) throw new HttpError(400, 'Type the trip name exactly to delete it.');
        const r = await db().from('trips').delete().eq('id', trip.id);
        if (r.error) throw r.error;
        break;
      }
      case 'remove_member': {
        mustOrganize(me);
        const id = str(b.memberId, 40);
        if (id === me.id) throw new HttpError(400, "The organizer can't be removed.");
        const r = await db().from('members').delete().eq('trip_id', trip.id).eq('id', id);
        if (r.error) throw r.error;
        break;
      }
      case 'update_trip': {
        mustOrganize(me);
        const nights = int(b.nights, 1, 10, trip.nights);
        const r = await db().from('trips').update({
          name: str(b.name, 80) || trip.name,
          nights,
          food: int(b.food, 0, 100000, trip.food),
        }).eq('id', trip.id);
        if (r.error) throw r.error;
        break;
      }
      default:
        throw new HttpError(400, 'Unknown action.');
    }
    if (pings.length || emails.length) {
      after(async () => {
        const { data: everyone } = await db().from('members').select('id').eq('trip_id', trip.id);
        const others = (everyone || []).map((m) => m.id).filter((id) => id !== me.id);
        for (const [who, msg, quiet] of pings) await notify(trip.id, who === 'others' ? others : who, msg, quiet);
        for (const [who, e] of emails) await emailMembers(who === 'others' ? others : who, e);
      });
    }
    return Response.json({ ok: true });
  });
}
