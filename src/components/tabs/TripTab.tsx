'use client';

import type { DateData, DestinationData, LodgingData, Member } from '@/lib/shared';
import { andList, hasPass, packingTips, tripAwards, clockLabel, destAirports, rideGroups, firstTee, landsTooLate, openVotes, settleUp, costOf, dayLabel, groupNames, money, parseDay, pickOf, plannedRounds, rangeLabel, teeAfter, teeMinutes, teeTimesNeeded, nightsOf, tripNights } from '@/lib/shared';
import { api, clearToken, firstName, initials, setToken } from '@/lib/client';
import { useEffect, useState } from 'react';
import { Callout, Chip, ConfLine, ConfirmButton, Icon, MoreMenu, useTrip, type TripCtx } from '../ui';
import { meSheet, whenSheet, whereSheet } from '../sheets';
import { NotifyCard, useNudge } from '../notify';
import { openItems } from '@/lib/openItems';
import { SettleUp } from '../SettleUp';
import { TodayCard } from '../TodayCard';
import { OnePagerButton } from '../OnePager';
import { TripBasics } from './VoteTab';
import { PassCard, PassLock } from '../TripPass';
import { PackageQuote } from '../PackageQuote';
import { useWeather, WeatherStrip } from '../live';
import { AppFooter } from '../Feedback';

export function TripTab() {
  const ctx = useTrip();
  const { state, go } = ctx;
  const n = state.members.length;
  const date = pickOf<DateData>(state, 'date');
  const dest = pickOf<DestinationData>(state, 'destination');
  const stay = pickOf<LodgingData>(state, 'lodging');
  const rounds = plannedRounds(state);
  const booked = rounds.filter((r) => r.data.booked).length;
  const flown = state.members.filter((m) => m.flight_price !== null).length;
  const avg = n ? state.members.reduce((s, m) => s + costOf(state, m).total, 0) / n : 0;

  let countdown: number | null = null;
  if (date.locked && date.option) {
    const t = new Date(); t.setHours(0, 0, 0, 0);
    countdown = Math.round((parseDay(date.option.data.start).getTime() - t.getTime()) / 864e5);
  }

  const status = (done: boolean, open: string) => done ? <Chip kind="good">Done</Chip> : <Chip kind="warn">{open}</Chip>;
  const steps = [
    { tab: 'vote' as const, title: 'Dates', meta: date.locked && date.option ? rangeLabel(date.option.data.start, nightsOf(state.trip, date.option.data)) : 'The organizer sets them', chip: status(date.locked, 'To do') },
    { tab: 'vote' as const, title: 'Destination', meta: dest.locked && dest.option ? dest.option.data.name : 'The organizer sets it', chip: status(dest.locked, 'To do') },
    { tab: 'stay' as const, title: 'Where we’re staying', meta: stay.option ? `${stay.option.data.name} ${stay.locked ? 'locked' : 'leading'}` : 'Suggest a house or hotel', chip: status(stay.locked, stay.option ? 'Voting' : 'To do') },
    { tab: 'golf' as const, title: 'Tee times', meta: rounds.length ? `${booked} of ${rounds.length} rounds booked · ${teeTimesNeeded(n)} tee times each` : 'No rounds in the plan yet', chip: status(rounds.length > 0 && booked === rounds.length, rounds.length ? `${rounds.length - booked} to book` : 'To do') },
    { tab: 'flights' as const, title: 'Flights', meta: `${flown} of ${n} have picked a flight${state.members.some((m) => 'flight_booked' in m) && flown ? ` · ${state.members.filter((m) => m.flight_booked).length} booked` : ''}`, chip: status(flown === n, `${n - flown} left`) },
  ];
  const doneCount = steps.filter((s) => s.chip.props.kind === 'good').length;
  const over = state.members.filter((m) => m.budget > 0 && costOf(state, m).total > m.budget);

  return (
    <>
      <div className="summary">
        <div className="stat"><span className="k">{date.locked ? 'Tee off in' : 'Dates'}</span><span className="v">{countdown !== null ? (countdown >= 0 ? `${countdown}d` : 'Done') : 'TBD'}</span><span className="n">{date.locked && date.option ? rangeLabel(date.option.data.start, nightsOf(state.trip, date.option.data)) : 'Not set yet'}</span></div>
        <div className="stat"><span className="k">Crew</span><span className="v">{n}</span><span className="n">{teeTimesNeeded(n)} foursome{teeTimesNeeded(n) > 1 ? 's' : ''}</span></div>
        <div className="stat"><span className="k">Per person</span><span className="v">{money(avg)}</span><span className="n">avg. so far</span></div>
      </div>

      {countdown !== null && countdown < -tripNights(state) ? <Recap /> : null}
      {countdown !== null && countdown > 0 && countdown <= 14 ? <BeforeYouGo days={countdown} /> : null}
      <TodayCard />
      <TripBasics />
      <GetStarted />
      <TripPlan />
      <PassCard />
      <PackageQuote />
      <YourTurn />
      <WaitingOn />
      <ToBook />

      {(countdown === null || countdown > 0) && date.locked && dest.locked && <section className="section">
        <div className="section-head"><h2>Trip checklist</h2><span className="sub">{doneCount} of {steps.length} settled</span></div>
        <div className="list">
          {steps.map((s) => (
            <button key={s.title} className="row" onClick={() => go(s.tab)}>
              <div className="grow"><div className="row-title">{s.title}</div><div className="row-meta">{s.meta}</div></div>
              {s.chip}{Icon.chev}
            </button>
          ))}
        </div>
        <div className="share-onepager"><OnePagerButton /></div>
      </section>}
      {countdown !== null && countdown <= 0 && <section className="section"><OnePagerButton /></section>}

      <Arrivals />

      <Money over={over} planning={!(date.locked && dest.locked)} />
      <NotifyCard />
      <Crew />
      <AppFooter tripCode={state.trip.code} />
    </>
  );
}

/**
 * Where and when, on Home (this used to be the Plan tab). Still being decided: the full vote, right here.
 * Locked: folded into one line (the plan card above already shows it), with the other options inside.
 */
/** Every confirmation number in one place, for check-in and the pro shop. Tap one to copy it. */
function Confirmations() {
  const { state, me } = useTrip();
  const date = pickOf<DateData>(state, 'date').option;
  const items: { label: string; value: string }[] = [];
  const stay = pickOf<LodgingData>(state, 'lodging');
  if (stay.locked && stay.option?.data.confirmation) items.push({ label: stay.option.data.name || 'Stay', value: stay.option.data.confirmation });
  for (const r of plannedRounds(state)) if (r.data.confirmation) items.push({ label: `${date ? dayLabel(date.data.start, r.data.day).split(',')[0] + ' · ' : ''}${r.data.course}`, value: String(r.data.confirmation) });
  for (const c of state.trip.cars || []) if (c.confirmation) items.push({ label: c.company ? `${c.company} car` : 'Rental car', value: c.confirmation });
  if (me?.flight_confirmation && me.flight_confirmation !== '•') items.push({ label: 'Your flight', value: me.flight_confirmation });
  if (!items.length) return null;
  return (
    <details className="confs">
      <summary>Confirmation numbers <span className="row-meta">{items.length}</span></summary>
      <div className="confs-list">
        {items.map((x, i) => <ConfLine key={i} label={x.label} value={x.value} />)}
      </div>
    </details>
  );
}

/** Once dates and destination are locked: the whole trip on one card, plus calendar and share. */
function TripPlan() {
  const ctx = useTrip();
  const { state, me } = ctx;
  const date = pickOf<DateData>(state, 'date');
  const dest = pickOf<DestinationData>(state, 'destination');
  if (!date.locked || !dest.locked || !date.option || !dest.option) return null;
  const start = date.option.data.start;
  const stay = pickOf<LodgingData>(state, 'lodging');
  const rounds = plannedRounds(state).slice().sort((a, b) => a.data.day - b.data.day || teeMinutes(a.data.time) - teeMinutes(b.data.time));
  const cal = me && state.calKey ? `/api/trips/${state.trip.code}/calendar?m=${me.id}&k=${state.calKey}` : '';

  const shareText = [
    `⛳ ${state.trip.name}`,
    `${rangeLabel(start, tripNights(state))} · ${dest.option.data.name}`,
    stay.option ? `Staying: ${stay.option.data.name}${stay.locked ? '' : ' (leading)'}` : '',
    ...rounds.map((r) => `${dayLabel(start, r.data.day)} ${r.data.time}: ${r.data.course}${r.data.booked ? '' : ' (not booked yet)'}`),
  ].filter(Boolean).join('\n');

  return (
    <section className="plan">
      <div className="plan-head">
        <div className="plan-head-row">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">The plan</div>
            <div className="plan-title">{dest.option.data.name}</div>
          </div>
          {me?.is_organizer && <MoreMenu label="Change where or when" items={[
            { label: 'Change where', onClick: () => whereSheet(ctx, dest.option!) },
            { label: 'Change the dates', onClick: () => whenSheet(ctx, date.option!) },
          ]} />}
        </div>
        <div className="row-meta">{rangeLabel(start, tripNights(state))} · {tripNights(state)} nights · {state.members.length} {state.members.length === 1 ? 'golfer' : 'golfers'}</div>
        {(() => { const t = new Date(); t.setHours(0, 0, 0, 0); return parseDay(start).getTime() + tripNights(state) * 864e5 >= t.getTime(); })() && <WeatherStrip place={dest.option.data.name} start={start} nights={tripNights(state)} />}
      </div>
      <div className="plan-rows">
        <div className="plan-row"><span className="k">Stay</span><span>{stay.option ? <>{stay.option.data.url ? <a href={stay.option.data.url} target="_blank" rel="noopener noreferrer">{stay.option.data.name}</a> : stay.option.data.name}{!stay.locked && <span className="row-meta"> · still voting</span>}</> : <span className="row-meta">Not picked yet</span>}</span></div>
        {Array.from({ length: tripNights(state) + 1 }, (_, i) => i + 1).map((d) => {
          const rs = rounds.filter((r) => r.data.day === d);
          return (
            <div className="plan-row" key={d}>
              <span className="k">{dayLabel(start, d)}</span>
              <span>{rs.length ? rs.map((r) => (
                // The round on the left, its booking status lined up on the right.
                <span key={r.id} className="plan-round">
                  <span className="plan-round-text">
                    <span className="plan-course">{r.data.course}</span>
                    <span className="row-meta" style={{ display: 'block' }}>{r.data.time}</span>
                    {groupNames(state, r.data.groups).map((g, i) => <span key={i} className="row-meta" style={{ display: 'block' }}>{teeAfter(r.data.time, i)}: {g}</span>)}
                  </span>
                  {r.data.booked ? <span className="chip good">Booked</span> : <span className="chip warn">Not booked</span>}
                </span>
              )) : <span className="row-meta">{d === 1 ? 'Travel in' : d === tripNights(state) + 1 ? 'Travel home' : 'No golf yet'}</span>}</span>
            </div>
          );
        })}
      </div>
      <Confirmations />
      <div className="btn-row">
        {cal && <a className="btn small" href={cal}>Add to Calendar</a>}
        <button className="btn small" onClick={() => share(ctx, shareText, `${location.origin}/t/${state.trip.code}`)}>Share the plan</button>
        {me?.is_organizer && <EmailPlan />}
        {me?.is_organizer && <ShareIdea />}
      </div>
    </section>
  );
}

/** The last two weeks: what's still open. The organizer sees everything; others see their own. */
function BeforeYouGo({ days }: { days: number }) {
  const { state, me, go } = useTrip();
  const date = pickOf<DateData>(state, 'date').option;
  const dest = pickOf<DestinationData>(state, 'destination').option;
  const wx = useWeather(dest?.data.name, date?.data.start, tripNights(state));
  if (!me) return null;
  const all = openItems(state);
  const rows = me.is_organizer ? all.map((i) => ({ text: i.who.includes(me.id) && i.mine ? i.mine : i.text, tab: i.tab })) : all.filter((i) => i.who.includes(me.id)).map((i) => ({ text: i.mine || i.text, tab: i.tab }));
  const fcDays = wx.data?.days.filter((d) => d.fc) ?? [];
  const tips = fcDays.length && date ? packingTips(fcDays, date.data.start, plannedRounds(state).map((r) => r.data)) : [];
  if (!rows.length && !tips.length) return me.is_organizer ? <Callout kind="good">Everything’s booked for the trip in {days} day{days > 1 ? 's' : ''}. Nice work.</Callout> : null;
  return (
    <section className="section">
      <div className="section-head"><h2>Before you go</h2><span className="sub">{days} day{days > 1 ? 's' : ''} out</span></div>
      {rows.length > 0 && (
        <div className="list">
          {rows.map((r, i) => (
            <button key={i} className="row" onClick={() => go(r.tab)}>
              <span className="todo-dot" aria-hidden="true" />
              <div className="grow"><div className="row-title before-text">{r.text}</div></div>
              <span className="chev" aria-hidden="true">›</span>
            </button>
          ))}
        </div>
      )}
      {tips.length > 0 && (
        <div className="card pack">
          <div className="row-title">What to pack</div>
          <ul>{tips.map((t) => <li key={t}>{t}</li>)}</ul>
          <div className="row-meta">From the {dest?.data.name.split(',')[0]} forecast.</div>
        </div>
      )}
    </section>
  );
}

/** After the trip: what happened, what it cost, what's left to settle, and a way to run it back. */
function Recap() {
  const ctx = useTrip();
  const { state, me } = ctx;
  const date = pickOf<DateData>(state, 'date').option;
  const dest = pickOf<DestinationData>(state, 'destination').option;
  const stay = pickOf<LodgingData>(state, 'lodging').option;
  if (!date || !dest) return null;
  const rounds = plannedRounds(state).slice().sort((a, b) => a.data.day - b.data.day || teeMinutes(a.data.time) - teeMinutes(b.data.time));
  const n = state.members.length;
  const avg = n ? state.members.reduce((s, m) => s + costOf(state, m).total, 0) / n : 0;
  const { payments } = settleUp(state);
  const mineOwed = me ? payments.filter((p) => p.from === me.id) : [];
  const start = date.data.start;
  const { headline, awards } = tripAwards(state);
  const first = (id: string) => (id === me?.id ? 'You' : firstName(state.members.find((m) => m.id === id)?.name || '?'));
  const firstPlain = (id: string) => firstName(state.members.find((m) => m.id === id)?.name || '?');
  const text = [
    `⛳ ${state.trip.name}: that’s a wrap`,
    `${dest.data.name} · ${rangeLabel(start, tripNights(state))} · ${n} golfers`,
    headline ? `🏆 ${headline}` : '',
    ...(hasPass(state) ? awards.map((a) => `• ${a.title}: ${andList(a.who.map(firstPlain))} (${a.detail})`) : []),
    '',
    ...rounds.map((r) => `${dayLabel(start, r.data.day)}: ${r.data.course}`),
    stay ? `Stayed at ${stay.data.name}` : '',
    `About ${money(avg)} each`,
  ].filter((x, i, arr) => x !== '' || (i > 0 && arr[i - 1] !== '')).join('\n');
  return (
    <section className="plan recap">
      <div className="plan-head">
        <div className="eyebrow">That’s a wrap</div>
        <div className="plan-title">{dest.data.name}</div>
        <div className="row-meta">{rangeLabel(start, tripNights(state))} · {n} golfers · {rounds.length} round{rounds.length === 1 ? '' : 's'}</div>
      </div>
      {headline && <div className="recap-headline"><span aria-hidden="true">{Icon.cup}</span>{headline}</div>}
      {awards.length > 0 && !hasPass(state) && <PassLock what="The awards" />}
      {awards.length > 0 && hasPass(state) && (
        <div className="recap-awards">
          {awards.map((a) => (
            <div key={a.title} className="recap-award">
              <span className="k">{a.title}</span>
              <b>{andList(a.who.map(first))}</b>
              <span className="row-meta">{a.detail}</span>
            </div>
          ))}
        </div>
      )}
      <div className="plan-rows">
        {rounds.map((r) => <div className="plan-row" key={r.id}><span className="k">{dayLabel(start, r.data.day)}</span><span>{r.data.course}</span></div>)}
        {stay && <div className="plan-row"><span className="k">Stay</span><span>{stay.data.name}</span></div>}
        <div className="plan-row"><span className="k">Cost</span><span>About <strong>{money(avg)}</strong> each</span></div>
        <div className="plan-row"><span className="k">Settle up</span><span>{payments.length ? `${payments.length} payment${payments.length > 1 ? 's' : ''} left${mineOwed.length ? ', including yours' : ''}` : (state.expenses?.length ? 'Everyone’s even' : 'Nothing logged')}</span></div>
      </div>
      <div className="btn-row">
        <button className="btn small" onClick={() => share(ctx, text, `${location.origin}/t/${state.trip.code}`)}>Share the recap</button>
        {me?.is_organizer && <ShareIdea />}
        <RunItBack />
      </div>
    </section>
  );
}

/** Start next year's trip from this one, then go there to invite everyone. */
function RunItBack() {
  const { state, toast } = useTrip();
  const [busy, setBusy] = useState(false);
  return (
    <button className="btn small primary" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await api<{ code: string; token: string; name: string }>(`/api/trips/${state.trip.code}/again`, { code: state.trip.code, body: {} });
        setToken(r.code, r.token);
        location.href = `/t/${r.code}`;
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Couldn’t start it. Try again.');
        setBusy(false);
      }
    }}>{busy ? <span className="spinner" /> : 'Run it back next year'}</button>
  );
}

/** Everything still waiting on my vote, across every tab. */
function YourTurn() {
  const { state, go } = useTrip();
  const o = openVotes(state);
  const rows = [
    { n: o.lodging, tab: 'stay' as const, one: 'place to stay', many: 'places to stay' },
    { n: o.round, tab: 'golf' as const, one: 'round of golf', many: 'rounds of golf' },
  ].filter((r) => r.n > 0);
  const total = rows.reduce((s, r) => s + r.n, 0);
  if (!state.options.length) return null;
  if (!total) return null;
  return (
    <section className="section">
      <div className="section-head"><h2>Your vote</h2><span className="sub">{total} waiting on you</span></div>
      <div className="list">
        {rows.map((r) => (
          <button key={r.one} className="row" onClick={() => go(r.tab)}>
            <div className="grow row-title">{r.n} {r.n === 1 ? r.one : r.many}</div>
            <span className="row-meta">Vote</span>{Icon.chev}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Who still has votes to cast, with a group text that names them. */
function WaitingOn() {
  const ctx = useTrip();
  const { state, me } = ctx;
  const { nudge, busy } = useNudge();
  if (!me || !state.options.length) return null;
  const KIND_WORD: Record<string, string> = { date: 'dates', destination: 'where we go', lodging: 'where we stay', round: 'tee times' };
  const people = state.members
    .filter((m) => m.id !== me.id)
    .map((m) => {
      const o = openVotes({ ...state, meId: m.id });
      const kinds = (['date', 'destination', 'lodging', 'round'] as const).filter((k) => o[k] > 0);
      return { m, n: o.date + o.destination + o.lodging + o.round, kinds };
    })
    .filter((p) => p.n > 0)
    .sort((a, b) => b.n - a.n);
  if (!people.length) return null;
  const names = people.map((p) => firstName(p.m.name));
  const list = andList(names);
  const kinds = [...new Set(people.flatMap((p) => p.kinds))].map((k) => KIND_WORD[k]);
  const what = kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(', ')} and ${kinds[kinds.length - 1]}`;
  const text = `${list}: still need your votes on ${what} for “${state.trip.name}”. Takes a minute:`;
  const most = people[0];
  return (
    <section className="section">
      <div className="section-head"><h2>Waiting on</h2><span className="sub">{people.length} {people.length === 1 ? 'person' : 'people'}</span></div>
      <div className="card waiting">
        <div className="avatars">{people.slice(0, 6).map((p) => <span className="avatar" key={p.m.id} title={p.m.name}>{initials(p.m.name)}</span>)}</div>
        <div className="row-meta">{list} {people.length === 1 ? 'still has' : 'still have'} votes to cast on {what}{people.length > 1 && most.n > people[people.length - 1].n ? `. ${firstName(most.m.name)} has the most left (${most.n}).` : '.'}</div>
      <div className="btn-row">
        <button className="btn primary grow" onClick={() => share(ctx, text, `${location.origin}/t/${state.trip.code}`)}>Text {people.length === 1 ? names[0] : `these ${people.length}`}</button>
        {me.is_organizer && <button className="btn" onClick={nudge} disabled={busy}>{busy ? <span className="spinner" /> : 'Send reminder'}</button>}
      </div>
      </div>
    </section>
  );
}

function Arrivals() {
  const { state, me } = useTrip();
  const dest = pickOf<DestinationData>(state, 'destination').option;
  const rides = rideGroups(state.members, dest ? destAirports(dest.data) : []);
  const names = (ms: Member[]) => andList(ms.map((m) => (m.id === me?.id ? 'You' : firstName(m.name))));
  const withFlights = state.members.filter((m) => m.flight_arrive_at);
  if (!withFlights.length) return null;
  const sorted = withFlights.slice().sort((a, b) => a.flight_arrive_at!.localeCompare(b.flight_arrive_at!));
  const last = sorted[sorted.length - 1];
  const tee = firstTee(state);
  const late: Member[] = sorted.filter((m) => landsTooLate(state, m.flight_arrive_at));
  return (
    <section className="section">
      <div className="section-head"><h2>Who lands when</h2><span className="sub">Last in: {firstName(last.name)}</span></div>
      <div className="list board">
        {sorted.map((m) => (
          <div className="row" key={m.id}>
            <span className="time">{clockLabel(m.flight_arrive_at!)}</span>
            <div className="grow"><div className="row-title">{m.name}</div><div className="row-meta">{m.flight_summary || m.airport}</div></div>
            {late.includes(m) && <Chip kind="bad">Misses tee time</Chip>}
          </div>
        ))}
      </div>
      {rides.map((g) => (
        <div className="ride" key={g.airport + g.from}>
          <div className="grow">
            <div className="row-title">Share a ride from {g.airport}</div>
            <div className="row-meta">{names(g.members)} land {clockLabel(g.from, false)}{g.to !== g.from ? `–${clockLabel(g.to, false)}` : ''}{g.members.some((m) => m.id === me?.id) ? '. Split one car instead of ' + g.members.length + '.' : '.'}</div>
          </div>
        </div>
      ))}
      {tee && <p className="hint">First tee: {tee.time}, {dayLabel(tee.start, 1)}.</p>}
    </section>
  );
}

/** Your cost up front; everyone's costs one tap away; settling up once there's something to settle. */
function Money({ over, planning }: { over: Member[]; planning: boolean }) {
  const { state, me } = useTrip();
  if (!me) return null;
  const stay = pickOf<LodgingData>(state, 'lodging');
  const c = costOf(state, me);
  const left = me.budget > 0 ? me.budget - c.total : null;
  const parts: [string, number, boolean][] = [['Flight', c.flight, me.flight_price !== null], ['Stay', c.stay, !!stay.option], ['Golf', c.golf, true], ...(state.trip.cars?.length ? [['Car', c.car, true] as [string, number, boolean]] : []), ['Food', c.food, true]];
  const showSettle = !planning || (state.expenses?.length || 0) > 0 || (state.trip.games?.list.length || 0) > 0;
  return (
    <section className="section">
      <div className="section-head"><h2>Money</h2>{!stay.option && <span className="sub">Stay not picked yet</span>}</div>
      <div className="card my-cost">
        <div className="my-cost-top">
          <div><div className="row-meta">Your trip, so far</div><div className="my-cost-total">{money(c.total)}</div></div>
          {left !== null && (left >= 0 ? <Chip kind="good">{money(left)} under budget</Chip> : <Chip kind="bad">{money(-left)} over budget</Chip>)}
        </div>
        <div className="my-cost-parts">
          {parts.map(([k, v, known]) => <div key={k}><span className="row-meta">{k}</span><b>{known ? money(v) : '—'}</b></div>)}
        </div>
      </div>
      {over.some((m) => m.id !== me.id) && <Callout kind="warn">{andList(over.filter((m) => m.id !== me.id).map((m) => firstName(m.name)))} {over.filter((m) => m.id !== me.id).length > 1 ? 'are' : 'is'} over budget with the current picks.</Callout>}
      <details className="expenses">
        <summary>Everyone’s cost · group total {money(state.members.reduce((s, m) => s + costOf(state, m).total, 0))}</summary>
        <CostTable />
        <p className="hint">Sharing a bed saves 25% on the stay. Food: {money(state.trip.food)} each.</p>
      </details>
      {showSettle && <SettleUp embedded />}
    </section>
  );
}

function CostTable() {
  const { state } = useTrip();
  const rows = state.members.map((m) => ({ m, c: costOf(state, m) }));
  const sum = (k: 'flight' | 'stay' | 'golf' | 'car' | 'food' | 'total') => rows.reduce((s, r) => s + r.c[k], 0);
  const cars = !!state.trip.cars?.length;
  return (
    <div className="scroll">
      <table className="sc">
        <thead><tr><th className="name">Golfer</th><th className="num">Flight</th><th className="num">Stay</th><th className="num">Golf</th>{cars && <th className="num">Car</th>}<th className="num">Food</th><th className="num">Total</th><th className="num">Budget</th></tr></thead>
        <tbody>
          {rows.map(({ m, c }) => {
            const diff = m.budget - c.total;
            return (
              <tr key={m.id} className={m.id === state.meId ? 'me' : ''}>
                <td className="name">{firstName(m.name)}</td>
                <td className="num">{m.flight_price === null ? <span className="row-meta">—</span> : money(c.flight)}</td>
                <td className="num">{money(c.stay)}</td>
                <td className="num">{money(c.golf)}</td>
                {cars && <td className="num">{money(c.car)}</td>}
                <td className="num">{money(c.food)}</td>
                <td className="num"><strong>{money(c.total)}</strong></td>
                <td className="num">{m.budget > 0 ? (diff >= 0 ? <Chip kind="good">{money(diff)} under</Chip> : <Chip kind="bad">{money(-diff)} over</Chip>) : <span className="row-meta">—</span>}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><td className="name">Group</td><td className="num">{money(sum('flight'))}</td><td className="num">{money(sum('stay'))}</td><td className="num">{money(sum('golf'))}</td>{cars && <td className="num">{money(sum('car'))}</td>}<td className="num">{money(sum('food'))}</td><td className="num">{money(sum('total'))}</td><td /></tr></tfoot>
      </table>
    </div>
  );
}

function Crew() {
  const ctx = useTrip();
  const { state, me } = ctx;
  return (
    <section className="section">
      <div className="section-head"><h2>Crew</h2><span className="sub">{state.members.length} going</span></div>
      {/* Everyone as a row of initials; tap for the full list. */}
      <details className="card crew-fold">
        <summary>
          <span className="crew-faces" aria-hidden="true">
            {state.members.slice(0, state.members.length > 7 ? 6 : 7).map((m) => <span key={m.id} className={`face${m.id === me?.id ? ' me' : ''}${m.flight_price !== null ? ' flown' : ''}`}>{initials(m.name)}</span>)}
            {state.members.length > 7 && <span className="face more">+{state.members.length - 6}</span>}
          </span>
          <span className="crew-see">See everyone</span>
        </summary>
      <div className="list crew-list">
        {state.members.map((m) => (
          <div className="row" key={m.id}>
            <div className="avatar">{initials(m.name)}</div>
            <div className="grow">
              <div className="row-title">{m.name}{m.is_organizer && <> <Chip kind="plain">Organizer</Chip></>}{m.id === me?.id && <> <Chip kind="flag">You</Chip></>}</div>
              <div className="row-meta">{m.airport || 'No airport yet'} · {m.bed === 'own' ? 'Own bed' : 'Will share'}{m.budget ? ` · budget ${money(m.budget)}` : ''}</div>
            </div>
            {m.id === me?.id && <button className="btn small ghost" onClick={() => meSheet(ctx)}>Edit</button>}
          </div>
        ))}
      </div>
      </details>
      <InviteButton ctx={ctx} className="btn primary block" label="Invite people" />
      <GroupUpdate ctx={ctx} />
      {me?.is_organizer ? <RemoveMember ctx={ctx} /> : (
        <ConfirmButton className="btn ghost danger block" label="Leave this trip" confirmLabel="Tap again to leave"
          onConfirm={async () => { if (await ctx.act('leave')) { clearToken(state.trip.code); location.href = '/'; } }} />
      )}
    </section>
  );
}

function InviteButton({ ctx, className, label }: { ctx: TripCtx; className: string; label: string }) {
  return (
    <button className={className} onClick={() => {
      const url = `${location.origin}/t/${ctx.state.trip.code}`;
      const text = `Join our golf trip “${ctx.state.trip.name}” and vote on dates, where we stay and where we play:`;
      share(ctx, text, url);
    }}>{label}</button>
  );
}

function GroupUpdate({ ctx }: { ctx: TripCtx }) {
  const { state } = ctx;
  return (
    <button className="btn ghost block" onClick={() => {
      const date = pickOf<DateData>(state, 'date'), dest = pickOf<DestinationData>(state, 'destination'), stay = pickOf<LodgingData>(state, 'lodging');
      const waiting = state.members.filter((m) => !state.votes.some((v) => v.member_id === m.id)).map((m) => firstName(m.name));
      const lines = [
        `⛳ ${state.trip.name}`,
        date.option ? `Dates: ${rangeLabel(date.option.data.start, nightsOf(state.trip, date.option.data))}${date.locked ? ' (locked)' : ' (leading)'}` : 'Dates: suggest some',
        dest.option ? `Where: ${dest.option.data.name}${dest.locked ? ' (locked)' : ' (leading)'}` : 'Where: suggest a place',
        stay.option ? `Stay: ${stay.option.data.name}${stay.locked ? ' (locked)' : ' (leading)'}` : '',
        waiting.length ? `Still need votes from ${andList(waiting)}` : '',
      ].filter(Boolean);
      share(ctx, lines.join('\n'), `${location.origin}/t/${state.trip.code}`);
    }}>Text the group an update</button>
  );
}

async function share(ctx: TripCtx, text: string, url: string) {
  if (navigator.share) {
    try { await navigator.share({ text, url }); return; } catch (e) { if ((e as Error).name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(`${text}\n${url}`);
    ctx.toast('Copied. Paste it in the group text.');
  } catch {
    ctx.sheet({ title: 'Copy this', body: <textarea className="card" style={{ width: '100%', minHeight: 140 }} readOnly defaultValue={`${text}\n${url}`} /> });
  }
}

function RemoveMember({ ctx }: { ctx: TripCtx }) {
  const others = ctx.state.members.filter((m) => !m.is_organizer);
  if (!others.length) return null;
  return (
    <details>
      <summary className="hint" style={{ cursor: 'pointer' }}>Remove someone from the trip</summary>
      <div className="list" style={{ marginTop: 8 }}>
        {others.map((m) => (
          <div className="row" key={m.id}>
            <div className="grow">{m.name}</div>
            <ConfirmButton className="btn small danger" label="Remove" confirmLabel="Tap to confirm" onConfirm={() => ctx.act('remove_member', { memberId: m.id })} />
          </div>
        ))}
      </div>
    </details>
  );
}

/** Organizer: email everyone with an account the plan, with their own cost. */
function EmailPlan() {
  const { state, toast } = useTrip();
  const [busy, setBusy] = useState(false);
  const code = state.trip.code;
  return (
    <button className="btn small" disabled={busy} onClick={async () => {
      setBusy(true);
      try {
        const r = await api<{ sent: number; of: number }>(`/api/trips/${code}/actions`, { code, body: { type: 'email_plan' } });
        toast(r.sent ? `Emailed the plan to ${r.sent} of ${r.of}. Guests without an account need the share link.` : 'Nobody on the trip has an account with trip emails on yet. Use Share the plan instead.');
      } catch (e) { toast(e instanceof Error ? e.message : 'Couldn’t email the plan.'); }
      setBusy(false);
    }}>{busy ? <span className="spinner" /> : 'Email the plan'}</button>
  );
}

/** The organizer's first-time guide after where and when (which have their own card): invite, stays, golf.
 *  Hides once all three are done, or when dismissed on this phone. */
function GetStarted() {
  const ctx = useTrip();
  const { state, me, go } = ctx;
  const key = `foursome:intro:${state.trip.code}`;
  const [hidden, setHidden] = useState(true);
  useEffect(() => { try { setHidden(localStorage.getItem(key) === '1'); } catch { setHidden(false); } }, [key]);
  if (hidden || !me || !me.is_organizer) return null;
  const has = (k: string) => state.options.some((o) => o.kind === k);
  const steps: { done: boolean; title: string; meta: string; action?: React.ReactNode }[] = [
    { done: state.members.length > 1, title: 'Invite the group', meta: 'One link. Friends join with their name and home city, no app or password.',
      action: <InviteButton ctx={ctx} className="btn small" label="Share invite link" /> },
    { done: has('lodging'), title: 'Find a place to stay', meta: 'Paste an Airbnb, Vrbo or hotel link and the details fill in.', action: <button className="btn small ghost" onClick={() => go('stay')}>Stays</button> },
    { done: has('round'), title: 'Add rounds of golf', meta: 'Courses near the destination show up on the Golf tab.', action: <button className="btn small ghost" onClick={() => go('golf')}>Golf</button> },
  ];
  if (steps.every((x) => x.done)) return null;
  const next = steps.findIndex((s) => !s.done);
  return (
    <section className="card get-started">
      <div className="section-head">
        <h2>Get started</h2>
        <button className="link-btn" onClick={() => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } setHidden(true); }}>Hide</button>
      </div>
      <ol className="gs-steps">
        {steps.map((s, i) => (
          <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : ''}>
            <span className="gs-mark" aria-hidden>{s.done ? '✓' : i + 1}</span>
            <div className="grow">
              <div className="row-title">{s.title}{s.done && <span className="sr-only"> (done)</span>}</div>
              {!s.done && <div className="row-meta">{s.meta}</div>}
              {!s.done && i === next && s.action && <div style={{ marginTop: 8 }}>{s.action}</div>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Things the organizer asked me to book that aren't booked yet. */
function ToBook() {
  const { state, me, go } = useTrip();
  if (!me) return null;
  const date = pickOf<DateData>(state, 'date').option;
  const items = state.options.filter((o) => o.locked && (o.kind === 'lodging' || o.kind === 'round'))
    .filter((o) => { const d = o.data as { owner?: string; booked?: boolean }; return d.owner === me.id && !d.booked; });
  const cars = (state.trip.cars || []).filter((c) => c.by === me.id && !c.booked);
  const total = items.length + cars.length;
  if (!total) return null;
  return (
    <section className="section">
      <div className="section-head"><h2>To book</h2><span className="sub">{total} on you</span></div>
      <div className="list">
        {items.map((o) => {
          const r = o.data as { course?: string; time?: string; day?: number; name?: string };
          return (
            <button key={o.id} className="row" onClick={() => go(o.kind === 'round' ? 'golf' : 'stay')}>
              <div className="grow">
                <div className="row-title">{o.kind === 'round' ? r.course : r.name}</div>
                <div className="row-meta">{o.kind === 'round' ? `${date ? dayLabel(date.data.start, r.day || 1) : `Day ${r.day}`} · ${r.time}` : 'Place to stay'}</div>
              </div>
              {Icon.chev}
            </button>
          );
        })}
        {cars.map((c) => (
          <button key={c.id} className="row" onClick={() => go('flights')}>
            <div className="grow">
              <div className="row-title">{c.company ? `${c.company} rental car` : 'Rental car'}</div>
              <div className="row-meta">{money(c.total)} · {c.riders.length} rider{c.riders.length === 1 ? '' : 's'}</div>
            </div>
            {Icon.chev}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Organizer: share the trip's courses and prices (no names) as a trip idea for other groups. */
function IdeaConfirm() {
  const { act, toast, sheet } = useTrip();
  const [busy, setBusy] = useState(false);
  return (
    <div className="form">
      <p className="sub">Posts this trip on the public <a href="/ideas" target="_blank" rel="noreferrer">Trip ideas</a> page, so any group can use it as a starting point. Anyone with the link can see it.</p>
      <div className="share-what">
        <div><b>Shown</b><span>Destination and airports, nights and month, group size, each round’s day, tee time, course and greens fee, and the stay’s price per person per night.</span></div>
        <div><b>Not shown</b><span>Names, the stay itself, flights, votes, scores, or anything else about your group. Nobody can see or join your trip from it.</span></div>
      </div>
      <div className="btn-row">
        <button className="btn primary" style={{ flex: 1 }} disabled={busy} onClick={async () => {
          setBusy(true);
          if (await act('share_idea')) { sheet(null); toast('Posted to Trip ideas'); }
          setBusy(false);
        }}>{busy ? <span className="spinner" /> : 'Post it publicly'}</button>
      </div>
    </div>
  );
}

function ShareIdea() {
  const { state, act, toast, sheet } = useTrip();
  if (plannedRounds(state).length < 2) return null;
  if (state.sharedIdea) {
    return (
      <>
        <a className="btn small" href={`/ideas/g-${state.sharedIdea}`}>View public trip idea</a>
        <ConfirmButton className="btn small ghost" label="Take it down" confirmLabel="Tap to take it down" onConfirm={async () => { if (await act('unshare_idea')) toast('Removed from Trip ideas'); }} />
      </>
    );
  }
  return (
    <button className="btn small ghost" onClick={() => sheet({ title: 'Post as a public trip idea?', body: <IdeaConfirm /> })}>Post as a public trip idea</button>
  );
}
