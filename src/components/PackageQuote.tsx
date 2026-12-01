'use client';

import { useEffect, useState } from 'react';
import type { DestinationData, LodgingData } from '@/lib/shared';
import { costOf, pickOf, plannedRounds } from '@/lib/shared';
import { api } from '@/lib/client';
import { useMe } from './account';
import { useTrip, type TripCtx } from './ui';

/**
 * "Get a package quote": local golf travel companies line up tee times and lodging (often at group rates),
 * paid by the courses and hotels. The organizer's request goes to the app owner, who passes it to a partner.
 */
export function PackageQuote() {
  const ctx = useTrip();
  const { state, me } = ctx;
  if (!me?.is_organizer) return null;
  const dest = pickOf<DestinationData>(state, 'destination');
  // Most useful while the stay and golf are still open; hide once both are booked.
  const stay = pickOf<LodgingData>(state, 'lodging');
  const rounds = plannedRounds(state);
  if (stay.locked && stay.option?.data.booked && rounds.length && rounds.every((r) => r.data.booked)) return null;
  const place = dest.locked && dest.option ? dest.option.data.name.split(',')[0] : '';
  if (state.quoteAt) {
    return (
      <section className="section">
        <div className="card quote-card done">
          <span className="quote-icon" aria-hidden="true">✓</span>
          <span className="grow"><span className="row-title">Package quote requested</span>
            <span className="row-meta">{new Date(state.quoteAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. A golf travel partner will email you{place ? ` about ${place}` : ''}.</span></span>
        </div>
      </section>
    );
  }
  return (
    <section className="section">
      <button className="card quote-card" onClick={() => quoteSheet(ctx)}>
        <span className="quote-icon" aria-hidden="true">⛳</span>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="row-title">Want a pro to build the package?</span>
          <span className="row-meta">Get a free quote from a golf travel company{place ? ` in ${place}` : ''}: tee times and lodging, often at group rates.</span>
        </span>
        <span className="btn small">Get a quote</span>
      </button>
    </section>
  );
}

function QuoteForm({ ctx }: { ctx: TripCtx }) {
  const { state } = ctx;
  const me = ctx.me!;
  const { me: account } = useMe();
  const avg = state.members.length ? Math.round(state.members.reduce((s, m) => s + costOf(state, m).total, 0) / state.members.length) : 0;
  const [name, setName] = useState(me.name);
  const [email, setEmail] = useState('');
  useEffect(() => { if (account?.profile?.email) setEmail((cur) => cur || account.profile.email || ''); }, [account]);
  const [phone, setPhone] = useState('');
  const [budget, setBudget] = useState(avg ? String(avg) : '');
  const [lodging, setLodging] = useState('No preference');
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const dest = pickOf<DestinationData>(state, 'destination');
  return (
    <form className="form" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true); setErr('');
      try {
        await api(`/api/trips/${state.trip.code}/quote`, { code: state.trip.code, body: { name, email, phone, budget: Number(budget) || undefined, lodging, notes, consent } });
        ctx.sheet(null);
        ctx.toast('Request sent. A golf travel partner will email you.');
      } catch (x) { setErr(x instanceof Error ? x.message : 'Couldn’t send it.'); }
      setBusy(false);
    }}>
      <p className="sub" style={{ margin: 0 }}>
        We’ll send your trip{dest.locked && dest.option ? ` to ${dest.option.data.name}` : ''} ({state.members.length} golfers, the dates and the rounds so far) to a golf travel company we trust. It’s free; they’re paid by the courses and hotels. You can still plan everything here.
      </p>
      <div className="grid2">
        <div className="field"><label htmlFor="q-name">Your name</label><input id="q-name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} /></div>
        <div className="field"><label htmlFor="q-email">Email</label><input id="q-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={120} autoComplete="email" /></div>
      </div>
      <div className="grid2">
        <div className="field"><label htmlFor="q-phone">Phone <span style={{ fontWeight: 400 }}>(optional)</span></label><input id="q-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={30} autoComplete="tel" /></div>
        <div className="field"><label htmlFor="q-budget">Budget per person ($)</label><input id="q-budget" type="number" inputMode="numeric" min={0} value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
      </div>
      <div className="field">
        <label htmlFor="q-lodging">Where you’d like to stay</label>
        <select id="q-lodging" value={lodging} onChange={(e) => setLodging(e.target.value)}>
          {['No preference', 'Condo or house', 'Hotel or resort', 'Stay-and-play resort'].map((x) => <option key={x}>{x}</option>)}
        </select>
      </div>
      <div className="field"><label htmlFor="q-notes">Anything else? <span style={{ fontWeight: 400 }}>(optional)</span></label><textarea id="q-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder="Courses you want to play, 36-hole days, airport…" /></div>
      <label className="check-row">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>Share my name, email, phone and these trip details with a golf travel partner so they can send me a quote.</span>
      </label>
      {err && <p className="error">{err}</p>}
      <button className="btn primary block" disabled={busy || !consent}>{busy ? <span className="spinner" /> : 'Request a free quote'}</button>
    </form>
  );
}

export function quoteSheet(ctx: TripCtx) {
  ctx.sheet({ title: 'Get a package quote', body: <QuoteForm ctx={ctx} /> });
}
