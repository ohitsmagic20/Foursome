'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TripState, VoteValue, DestinationData, DateData } from '@/lib/shared';
import { openVotes, withQueuedScores, pickOf, rangeLabel, nightsOf, tripPlace } from '@/lib/shared';
import { api, OfflineError, rememberTrip, setToken, initials } from '@/lib/client';
import { GuestFields, ProfileForm, SignIn, useMe } from './account';
import { Ctx, Icon, Sheet, type SheetSpec, type TabId, type TripCtx } from './ui';
import { TripTab } from './tabs/TripTab';
import { CupTab } from './Cup';
import { StayTab } from './tabs/StayTab';
import { GolfTab } from './tabs/GolfTab';
import { FlightsTab } from './tabs/FlightsTab';
import { tripSheet } from './sheets';
import { registerServiceWorker } from './notify';
import { enqueue, onOutboxChange, queueKey, readOutbox, removeFromOutbox, type OutboxItem } from '@/lib/outbox';
import { SwitcherSheet } from './TripSwitcher';

// Where and when live on Home; the Cup sits in the middle of the bar.
const TABS: { id: TabId; label: string }[] = [
  { id: 'trip', label: 'Home' },
  { id: 'stay', label: 'Stay' },
  { id: 'cup', label: 'Cup' },
  { id: 'golf', label: 'Golf' },
  { id: 'flights', label: 'Flights' },
];
/** Scroll Home to where and when (old #vote links and checklist rows land here). */
const toDecide = () => setTimeout(() => document.getElementById('decide')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
const POLL_MS = 5000;

export default function TripApp({ code }: { code: string }) {
  const [state, setState] = useState<TripState | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<TabId>('trip');
  const [sheetSpec, setSheet] = useState<SheetSpec | null>(null);
  const [toastMsg, setToast] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef(0);

  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [offline, setOffline] = useState(false);
  const flushing = useRef(false);
  useEffect(() => { setOutbox(readOutbox(code)); return onOutboxChange(() => setOutbox(readOutbox(code))); }, [code]);

  /** Send queued score taps, oldest first. Stops at the first one that still can't get through. */
  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    let sent = 0;
    try {
      for (const item of readOutbox(code)) {
        try {
          await api(`/api/trips/${code}/actions`, { code, body: item.body });
          sent++;
        } catch (e) {
          if (e instanceof OfflineError) { setOffline(true); break; }
          // The server said no (the match was deleted, say): drop it so the queue doesn't stick.
          setToast(`A score from earlier didn’t save: ${e instanceof Error ? e.message : 'unknown error'}`);
        }
        removeFromOutbox(code, item.key, item.at);
      }
    } finally {
      flushing.current = false;
    }
    return sent;
  }, [code]);

  const load = useCallback(async () => {
    try {
      if (readOutbox(code).length && await flush()) {/* synced; the fresh state below includes them */}
      const s = await api<TripState>(`/api/trips/${code}`, { code });
      if (pending.current === 0) setState(s); // don't overwrite a vote that's still saving
      setError('');
      setOffline(false);
      try { localStorage.setItem(`foresome:state:${code}`, JSON.stringify(s)); } catch { /* full or private */ }
      if (s.meId) {
        // Remember what this trip looks like so the trip switcher can show its dates and place.
        const d = pickOf<DateData>(s, 'date'), p = pickOf<DestinationData>(s, 'destination');
        rememberTrip(code, s.trip.name, {
          start: d.option?.data.start || null, nights: nightsOf(s.trip, d.option?.data), destination: p.option?.data.name || null,
          members: s.members.length, tentative: (!!d.option && !d.locked) || (!!p.option && !p.locked),
        });
      }
    } catch (e) {
      if (e instanceof OfflineError) {
        setOffline(true);
        // No signal: show the last copy this phone saw, so scoring still works.
        setState((cur) => {
          if (cur) return cur;
          try { const c = localStorage.getItem(`foresome:state:${code}`); return c ? JSON.parse(c) as TripState : cur; } catch { return cur; }
        });
        setError((cur) => cur || 'No connection right now.');
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not load the trip.');
    }
  }, [code, flush]);

  useEffect(() => {
    const up = () => { setOffline(false); load(); };
    const down = () => setOffline(true);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    if (!navigator.onLine) setOffline(true);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, [load]);

  // Keep everyone in sync: refresh every few seconds while the app is on screen.
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, POLL_MS);
    const vis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load]);

  useEffect(() => { registerServiceWorker(); }, []);

  // Back from Stripe's checkout (?pass=cs_…): confirm the payment, then tidy the address.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const session = q.get('pass');
    if (!session) return;
    q.delete('pass');
    window.history.replaceState(null, '', `${window.location.pathname}${q.toString() ? `?${q}` : ''}${window.location.hash}`);
    api<{ paid: boolean }>(`/api/trips/${code}/pass?session=${encodeURIComponent(session)}`, { code })
      .then((r) => { setToast(r.paid ? 'Trip Pass unlocked for everyone. Thanks!' : 'The payment hasn’t gone through yet. It’ll unlock as soon as it does.'); load(); })
      .catch(() => setToast('We couldn’t confirm the payment yet. It’ll unlock as soon as Stripe tells us.'));
  }, [code, load]);

  useEffect(() => {
    const h = window.location.hash.slice(1) as TabId;
    if (h === 'vote') { setTab('trip'); toDecide(); }
    else if (TABS.some((t) => t.id === h)) setTab(h);
  }, []);

  const toast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 2200);
  }, []);

  const act = useCallback(async (type: string, payload: Record<string, unknown> = {}) => {
    const key = queueKey(type, payload);
    const body = { type, ...payload };
    // Score taps keep their order: if earlier ones are still waiting for signal, this one waits behind them.
    if (key && readOutbox(code).length) {
      enqueue(code, key, body);
      flush().then((n) => { if (n) load(); });
      return true;
    }
    try {
      pending.current++;
      await api(`/api/trips/${code}/actions`, { code, body });
      return true;
    } catch (e) {
      if (key && e instanceof OfflineError) {
        enqueue(code, key, body);
        setOffline(true);
        return true;
      }
      if (e instanceof OfflineError) {
        toast('No signal. That didn’t save. Try again when you’re back online.');
        return false;
      }
      toast(e instanceof Error ? e.message : 'That did not save. Try again.');
      return false;
    } finally {
      pending.current--;
      load();
    }
  }, [code, load, toast]);

  const vote = useCallback((optionId: string, value: VoteValue | null) => {
    setState((s) => {
      if (!s || !s.meId) return s;
      const votes = s.votes.filter((v) => !(v.option_id === optionId && v.member_id === s.meId));
      if (value) votes.push({ option_id: optionId, member_id: s.meId, value });
      return { ...s, votes };
    });
    act('vote', { optionId, value });
  }, [act]);

  const go = useCallback((t: TabId) => {
    if (t === 'vote') {
      // The old Plan tab: its votes are on Home now.
      setTab('trip');
      history.replaceState(null, '', '#trip');
      toDecide();
      return;
    }
    setTab(t);
    history.replaceState(null, '', `#${t}`);
    window.scrollTo({ top: 0 });
  }, []);

  // Which destination the Stay and Golf tabs are showing. Once the place is locked, it's that one.
  const [chosen, setChosen] = useState<string | null>(null);
  const place = useMemo(() => {
    if (!state) return null;
    const ds = state.options.filter((o) => o.kind === 'destination');
    const locked = ds.find((d) => d.locked);
    if (locked) return locked.id;
    return chosen && ds.some((d) => d.id === chosen) ? chosen : tripPlace(state);
  }, [state, chosen]);
  const view = useCallback((id: string, t?: TabId) => { setChosen(id); if (t) go(t); }, [go]);
  const me = useMemo(() => state?.members.find((m) => m.id === state.meId) || null, [state]);
  const shown = useMemo(() => state ? withQueuedScores(state, outbox) : null, [state, outbox]);
  const ctx: TripCtx | null = useMemo(() => shown ? { state: shown, me, act, outbox, vote, toast, sheet: setSheet, go, place, view } : null, [shown, me, act, outbox, vote, toast, go, place, view]);

  if (error && !state && offline) {
    return <div className="app no-tabs"><div className="hero"><h1>No signal</h1><p>This trip hasn’t been opened on this phone with a connection yet. It’ll load as soon as you’re back online.</p><button className="btn primary" onClick={() => load()}>Try again</button></div></div>;
  }
  if (error && !state) {
    return <div className="app no-tabs"><div className="hero"><h1>Trip not found</h1><p>{error}</p><a className="btn primary" href="/">Go to Foresome</a></div></div>;
  }
  if (!state || !ctx) {
    return <div className="app no-tabs"><div className="empty" style={{ paddingTop: 80 }}><span className="spinner" style={{ display: 'inline-block' }} /></div></div>;
  }
  if (!state.meId) {
    return <JoinScreen state={state} code={code} onJoined={load} />;
  }

  const date = pickOf<DateData>(state, 'date');
  const dest = pickOf<DestinationData>(state, 'destination');
  const eyebrow = [
    dest.locked && dest.option ? dest.option.data.name : 'Destination TBD',
    date.locked && date.option ? rangeLabel(date.option.data.start, nightsOf(state.trip, date.option.data)) : `${state.trip.nights} nights`,
  ].join(' · ');

  return (
    <Ctx.Provider value={ctx}>
      <div className="app">
        <header className="top">
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">{eyebrow}</div>
            <button className="trip-switch" onClick={() => setSheet({ title: 'Your trips', body: <SwitcherSheet current={code} /> })} aria-label={`${state.trip.name}. Switch trips or start a new one`}>
              <h1>{state.trip.name}</h1>{Icon.down}
            </button>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {me?.is_organizer && <button className="icon-btn" aria-label="Edit trip" onClick={() => tripSheet(ctx)}>{Icon.edit}</button>}
            <a className="avatar-btn" href={`/profile?back=/t/${code}`} aria-label="Your profile">{initials(me?.name || '?')}</a>
          </div>
        </header>
        {(offline || outbox.length > 0) && (
          <div className={`offline-bar${offline ? '' : ' syncing'}`} role="status">
            <span className="dot" />
            {offline
              ? outbox.length
                ? `No signal. ${outbox.length} score${outbox.length === 1 ? '' : 's'} saved on this phone. ${outbox.length === 1 ? 'It' : 'They'}’ll sync on their own.`
                : 'No signal. Showing the last update; scores you enter will save on this phone.'
              : `Back online. Syncing ${outbox.length} score${outbox.length === 1 ? '' : 's'}…`}
          </div>
        )}
        <main className="stack">
          {tab === 'trip' && <TripTab />}
          {tab === 'cup' && <CupTab />}
          {tab === 'stay' && <StayTab />}
          {tab === 'golf' && <GolfTab />}
          {tab === 'flights' && <FlightsTab />}
        </main>
      </div>
      <nav className="tabs" aria-label="Sections">
        <div className="in">
          {TABS.map((t) => (
            <button key={t.id} className={`tab${t.id === 'cup' ? ' tab-cup' : ''}`} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
              {t.id === 'cup' ? <span className="tab-cup-badge">{Icon.cup}</span> : Icon[t.id]}{t.label}
              {t.id !== 'cup' && t.id !== 'flights' && unvoted(state, t.id) > 0 && <span className="badge">{unvoted(state, t.id)}</span>}
            </button>
          ))}
        </div>
      </nav>
      <Sheet spec={sheetSpec} onClose={() => setSheet(null)} />
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </Ctx.Provider>
  );
}

/** How many open options on a tab still need my vote. */
function unvoted(state: TripState, tab: TabId): number {
  const o = openVotes(state);
  return tab === 'stay' ? o.lodging : tab === 'golf' ? o.round : 0;
}

/** On the invite page: who's already in, and where and when, if the organizer has set them. */
function InvitePreview({ state }: { state: TripState }) {
  const p = state.preview;
  if (!p) return null;
  const names = p.names || [];
  const facts: [string, string][] = [
    ['Where', p.place || 'The organizer is still picking'],
    ['When', p.dates || 'The organizer is still picking'],
  ];
  return (
    <div className="card invite-preview">
      {names.length > 0 && (
        <div className="invite-who">
          <div className="avatars">{names.slice(0, 6).map((n, i) => <span className="avatar" key={i}>{n.slice(0, 1).toUpperCase()}</span>)}</div>
          <span className="row-meta">{names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${p.count - 3} more`} {p.count === 1 ? 'is' : 'are'} in</span>
        </div>
      )}
      <div className="plan-rows">
        {facts.map(([k, v]) => <div className="plan-row" key={k}><span className="k">{k}</span><span>{v}</span></div>)}
      </div>
    </div>
  );
}

function JoinScreen({ state, code, onJoined }: { state: TripState; code: string; onJoined: () => void }) {
  const { me, setMe, reload } = useMe();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [signIn, setSignIn] = useState(false);
  const org = state.preview?.organizer;
  const count = state.preview?.count ?? 0;

  async function join(details: Record<string, unknown> = {}) {
    setErr('');
    setBusy(true);
    try {
      const r = await api<{ token: string }>(`/api/trips/${code}/join`, { body: details });
      setToken(code, r.token);
      rememberTrip(code, state.trip.name);
      onJoined();
    } catch (x) {
      setErr(x instanceof Error ? x.message : 'Could not join.');
      setBusy(false);
    }
  }

  return (
    <div className="app no-tabs">
      <div className="hero">
        <div className="eyebrow">You’re invited</div>
        <h1>{state.trip.name}</h1>
        <p>{org ? `${org} is organizing` : 'A golf trip'} with {count} {count === 1 ? 'person' : 'people'} so far. Join to pick where to stay and where to play, and line up your flight.</p>
      </div>
      <InvitePreview state={state} />
      {me === undefined && <div className="empty"><span className="spinner" style={{ display: 'inline-block' }} /></div>}

      {me === null && !signIn && (
        <form className="card form" onSubmit={(e) => { e.preventDefault(); join(Object.fromEntries(new FormData(e.currentTarget))); }}>
          <GuestFields />
          {err && <p className="error" role="alert">{err}</p>}
          <button className="btn primary block" disabled={busy}>{busy ? <span className="spinner" /> : `Join ${state.trip.name}`}</button>
          <p className="legal-links">By joining you agree to the <a href="/terms">Terms</a> and <a href="/privacy">Privacy policy</a>.</p>
          <button type="button" className="btn small ghost" onClick={() => setSignIn(true)}>I have a Foresome account</button>
        </form>
      )}
      {me === null && signIn && (
        <div className="stack">
          <SignIn title="Sign in to join" onDone={() => reload()} />
          <button className="btn small ghost" onClick={() => setSignIn(false)}>Join with just my name instead</button>
        </div>
      )}

      {me && !me.complete && (
        <div className="card">
          <ProfileForm profile={me.profile} submitLabel="Save and continue" intro={<p className="sub">One-time setup.</p>} onSaved={(r) => setMe({ ...me, ...r })} />
        </div>
      )}
      {me && me.complete && (
        <div className="card form">
          <div className="join-me">
            <div className="avatar big">{initials(me.profile.name)}</div>
            <div>
              <div className="row-title" style={{ fontSize: 17 }}>{me.profile.name}</div>
              <div className="row-meta">Flying from {me.profile.airport} · {me.profile.bed === 'own' ? 'own bed' : 'fine sharing'}{me.profile.budget ? ` · budget $${me.profile.budget.toLocaleString()}` : ''}</div>
            </div>
          </div>
          {err && <p className="error" role="alert">{err}</p>}
          <button className="btn primary block" onClick={() => join()} disabled={busy}>{busy ? <span className="spinner" /> : `Join ${state.trip.name}`}</button>
          <a className="btn small ghost" href={`/profile?back=/t/${code}`}>Edit my details first</a>
        </div>
      )}
    </div>
  );
}
