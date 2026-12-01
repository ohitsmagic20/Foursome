import { after } from 'next/server';
import { db, handle, HttpError, loadState, logError, memberFromRequest, rateLimit, tripByCode } from '@/lib/server';
import { APP_URL, emailOwner } from '@/lib/email';
import { ownerEmails } from '@/lib/owner';
import { costOf, pickOf, plannedRounds, tripNights, type DateData, type DestinationData } from '@/lib/shared';

export const dynamic = 'force-dynamic';

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// "Get a package quote": the organizer asks a golf travel company to put the trip together.
// The request is saved (leads table) and emailed to the app owner, who passes it to a partner.
export function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const trip = await tripByCode(code);
    const me = await memberFromRequest(req, trip.id, true);
    if (!me.is_organizer) throw new HttpError(403, 'Only the organizer can ask for a package quote.');
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    if (b.consent !== true) throw new HttpError(400, 'Check the box to share your details with a golf travel partner.');
    const name = str(b.name, 80);
    const email = str(b.email, 120).toLowerCase();
    if (!name) throw new HttpError(400, 'Add your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new HttpError(400, 'Add an email the partner can reply to.');
    await rateLimit(`quote:${trip.id}`, 3, 60 * 24, 'You’ve already asked for a quote today. A partner will be in touch.');

    const state = await loadState(trip, me);
    const dest = pickOf<DestinationData>(state, 'destination');
    const date = pickOf<DateData>(state, 'date');
    const rounds = plannedRounds(state).length || state.options.filter((o) => o.kind === 'round').length;
    const avg = state.members.length ? Math.round(state.members.reduce((s, m) => s + costOf(state, m).total, 0) / state.members.length) : 0;
    const budget = Math.round(Number(b.budget)) || avg || null;
    const row = {
      trip_id: trip.id, member_id: me.id, name, email, phone: str(b.phone, 30) || null,
      destination: dest.locked && dest.option ? dest.option.data.name : str(b.destination, 120) || null,
      start_date: date.locked && date.option ? date.option.data.start : null,
      nights: tripNights(state), golfers: Math.max(state.members.length, Math.round(Number(b.golfers)) || 0), rounds,
      budget, lodging: str(b.lodging, 40) || null, notes: str(b.notes, 1000) || null,
    };
    const r = await db().from('leads').insert(row);
    if (r.error) {
      if (/leads/.test(r.error.message)) {
        await logError('server', 'Run supabase/012_pass_and_leads.sql: the leads table is missing', `/t/${trip.code}`);
        throw new HttpError(503, 'Package quotes need a quick database update. The app owner has been told.');
      }
      throw r.error;
    }
    after(() => emailOwner(ownerEmails(), `New package quote request: ${row.destination || 'destination TBD'}, ${row.golfers} golfers`, [
      `${name} <${email}>${row.phone ? `, ${row.phone}` : ''} wants a golf package quote.`,
      `Trip: ${trip.name}`,
      `Where: ${row.destination || 'not set yet'}`,
      `When: ${row.start_date || 'dates not set'}, ${row.nights} nights`,
      `Group: ${row.golfers} golfers, ${row.rounds} rounds`,
      `Budget: ${row.budget ? `about $${row.budget} per person` : 'not given'}${row.lodging ? ` · Lodging: ${row.lodging}` : ''}`,
      row.notes ? `Notes: ${row.notes}` : '',
      `All requests: ${APP_URL}/stats`,
    ].filter(Boolean)).then(() => undefined).catch(() => undefined));
    return Response.json({ ok: true });
  });
}
