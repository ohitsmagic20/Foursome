'use client';

import { useState } from 'react';
import { PASS_FEATURES, freeCupRound, hasPass, money, plannedRounds, type TripState } from '@/lib/shared';
import { api } from '@/lib/client';
import { useTrip, type TripCtx } from './ui';

const price = (state: TripState) => money((state.passInfo?.price || 0) / 100);

/** Send the buyer to Stripe's checkout page; they come back to the trip with ?pass=… */
async function buy(ctx: TripCtx, setBusy: (b: boolean) => void) {
  setBusy(true);
  try {
    const r = await api<{ url: string }>(`/api/trips/${ctx.state.trip.code}/pass`, { code: ctx.state.trip.code, body: {} });
    window.location.href = r.url;
  } catch (e) {
    ctx.toast(e instanceof Error ? e.message : 'The payment page couldn’t be opened.');
    setBusy(false);
  }
}

function PassBody({ ctx, reason }: { ctx: TripCtx; reason?: string }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="form pass-sheet">
      {reason && <p className="sub" style={{ margin: 0 }}>{reason}</p>}
      <div className="pass-price"><b>{price(ctx.state)}</b><span>once, for this whole trip and everyone on it</span></div>
      <ul className="pass-list">{PASS_FEATURES.map((f) => <li key={f}>{f}</li>)}</ul>
      <p className="hint" style={{ margin: 0 }}>Planning the trip stays free: where and when, stays, tee times, flights, costs and Settle up. One person pays and the whole group gets it. No subscription.</p>
      <button className="btn primary block" disabled={busy} onClick={() => buy(ctx, setBusy)}>{busy ? <span className="spinner" /> : `Unlock for ${price(ctx.state)}`}</button>
      <p className="hint" style={{ margin: 0, textAlign: 'center' }}>Secure checkout by Stripe. Not happy? Email us within 30 days for a refund.</p>
    </div>
  );
}

export function passSheet(ctx: TripCtx, reason?: string) {
  ctx.sheet({ title: 'Trip Pass', body: <PassBody ctx={ctx} reason={reason} /> });
}

/** On Home while the trip doesn't have the pass. */
export function PassCard() {
  const ctx = useTrip();
  const { state } = ctx;
  if (hasPass(state)) return null;
  return (
    <section className="section">
      <button className="card pass-card" onClick={() => passSheet(ctx)}>
        <span className="pass-badge" aria-hidden="true">★</span>
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="row-title">Trip Pass · {price(state)} for the whole group</span>
          <span className="row-meta">Unlock every round of the cup, side games, the one-pager and the recap. One payment, no subscription.</span>
        </span>
        <span className="btn small primary">See it</span>
      </button>
    </section>
  );
}

/** A small "part of the Trip Pass" note in place of a locked control. */
export function PassLock({ what, compact }: { what: string; compact?: boolean }) {
  const ctx = useTrip();
  return (
    <button type="button" className={`pass-lock${compact ? ' compact' : ''}`} onClick={() => passSheet(ctx, `${what} is part of the Trip Pass.`)}>
      <span aria-hidden="true">🔒</span><span className="grow">{what} comes with the Trip Pass</span><b>Unlock</b>
    </button>
  );
}

/** Whether a cup match can be scored: always with the pass, otherwise only the first round's matches. */
export function useCanScore(round: string): boolean {
  const { state } = useTrip();
  if (hasPass(state)) return true;
  return freeCupRound(state.trip.cup, plannedRounds(state)) === round;
}
