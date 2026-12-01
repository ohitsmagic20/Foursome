'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/client';
import { SignIn, useMe } from '@/components/account';

interface Stats {
  trips: number; trips7: number; trips30: number; planned: number; members: number; guests: number; accounts: number;
  expenses: number; shared: number; errors7: number; groupSize: number;
  weeks: { start: string; trips: number }[]; ideas: { slug: string; trips: number }[];
  errors: { at: string; source: string; message: string; path: string }[];
  funnel: { key: string; label: string; trips: number }[]; funnelDays: number;
  feedback: { at: string; message: string; email: string; path: string; trip_code: string }[];
}

const WINDOWS: [number, string][] = [[0, 'All time'], [90, '90 days'], [30, '30 days']];

/** For the app owner only: is anyone using it, and is anything breaking? */
export default function StatsPage() {
  const { me } = useMe();
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  const [days, setDays] = useState(0);
  useEffect(() => { if (me) api<Stats>(`/api/stats?days=${days}`).then(setS).catch((e) => setErr(e instanceof Error ? e.message : 'Couldn’t load.')); }, [me, days]);
  const max = Math.max(1, ...(s?.weeks || []).map((w) => w.trips));
  const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  return (
    <div className="app no-tabs">
      <header className="top"><div><a className="eyebrow" href="/profile" style={{ textDecoration: 'none' }}>‹ Profile</a><h1>App stats</h1></div></header>
      {me === null && <SignIn onDone={() => location.reload()} />}
      {err && <p className="error">{err}</p>}
      {s && (
        <main className="stack">
          <div className="summary">
            <div className="stat"><span className="k">Trips</span><span className="v">{s.trips}</span><span className="n">{s.trips7} this week</span></div>
            <div className="stat"><span className="k">People</span><span className="v">{s.members}</span><span className="n">{s.groupSize} per trip</span></div>
            <div className="stat"><span className="k">Planned</span><span className="v">{s.planned}</span><span className="n">dates + place locked</span></div>
          </div>
          <Funnel s={s} days={days} setDays={setDays} />
          <Leads />
          <section className="section">
            <div className="section-head"><h2>Feedback</h2><span className="sub">{s.feedback.length ? `${s.feedback.length} latest` : ''}</span></div>
            {s.feedback.length ? (
              <div className="list">
                {s.feedback.map((f, i) => (
                  <div className="row" key={i} style={{ alignItems: 'flex-start' }}>
                    <div className="grow">
                      <div className="feedback-msg">{f.message}</div>
                      <div className="row-meta">{when(f.at)}{f.path ? ` · ${f.path}` : ''}{f.email ? <> · <a href={`mailto:${f.email}`}>{f.email}</a></> : ''}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="sub">No feedback yet. People send it from the Feedback link at the bottom of each screen.</p>}
          </section>
          <section className="section">
            <h2>New trips by week</h2>
            <div className="card stats-weeks">
              {s.weeks.map((w) => (
                <div key={w.start} className="stats-week" title={`${w.trips} trips, week of ${w.start}`}>
                  <span className="stats-bar" style={{ height: `${(w.trips / max) * 100}%` }} />
                  <span className="row-meta">{w.trips}</span>
                </div>
              ))}
            </div>
            <p className="hint">Last 8 weeks · {s.trips30} trips in the last 30 days</p>
          </section>
          <section className="section">
            <h2>People</h2>
            <div className="list">
              <div className="row"><div className="grow">Accounts</div><b>{s.accounts}</b></div>
              <div className="row"><div className="grow">Guests (no account)</div><b>{s.guests}</b></div>
              <div className="row"><div className="grow">Expenses logged</div><b>{s.expenses}</b></div>
              <div className="row"><div className="grow">Trips shared as ideas</div><b>{s.shared}</b></div>
            </div>
          </section>
          <section className="section">
            <h2>Trip ideas used</h2>
            {s.ideas.length ? (
              <div className="list">{s.ideas.map((i) => <div className="row" key={i.slug}><div className="grow">{i.slug}</div><b>{i.trips}</b></div>)}</div>
            ) : <p className="sub">No trips started from an idea yet.</p>}
          </section>
          <section className="section">
            <div className="section-head"><h2>Errors</h2><span className="sub">{s.errors7} this week</span></div>
            {s.errors.length ? (
              <div className="list">
                {s.errors.map((e, i) => (
                  <div className="row" key={i} style={{ alignItems: 'flex-start' }}>
                    <div className="grow"><div className="row-title" style={{ fontWeight: 500, fontSize: 14 }}>{e.message}</div><div className="row-meta">{when(e.at)} · {e.source}{e.path ? ` · ${e.path}` : ''}</div></div>
                  </div>
                ))}
              </div>
            ) : <p className="sub">No errors recorded.</p>}
          </section>
        </main>
      )}
    </div>
  );
}

/** Where trips stall: each step with how many trips reached it, as a share of trips created. */
function Funnel({ s, days, setDays }: { s: Stats; days: number; setDays: (d: number) => void }) {
  const total = s.funnel[0]?.trips || 0;
  let worst = -1, worstDrop = 0;
  s.funnel.forEach((f, i) => {
    if (!i) return;
    const prev = s.funnel[i - 1].trips;
    const drop = prev ? (prev - f.trips) / prev : 0;
    if (prev >= 3 && drop > worstDrop) { worstDrop = drop; worst = i; }
  });
  return (
    <section className="section">
      <div className="section-head"><h2>How far trips get</h2></div>
      <div className="seg" role="group" aria-label="Trips started in">
        {WINDOWS.map(([d, label]) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{label}</button>)}
      </div>
      {total === 0 ? <p className="sub">No trips started in this window.</p> : (
        <div className="list funnel">
          {s.funnel.map((f, i) => {
            const pct = Math.round((f.trips / total) * 100);
            return (
              <div className={`row funnel-row${i === worst ? ' worst' : ''}`} key={f.key}>
                <div className="grow">
                  <div className="row-title">{f.label}</div>
                  <div className="funnel-track"><span style={{ width: `${pct}%` }} /></div>
                  {i === worst && <div className="row-meta">Biggest drop: {Math.round(worstDrop * 100)}% of trips stop here</div>}
                </div>
                <div className="funnel-num"><b>{f.trips}</b><span className="row-meta">{pct}%</span></div>
              </div>
            );
          })}
        </div>
      )}
      <p className="hint">Steps don’t always happen in this order. Each counts trips that ever reached it.</p>
    </section>
  );
}

interface Lead {
  id: string; created_at: string; name: string; email: string; phone: string | null; destination: string | null;
  start_date: string | null; nights: number | null; golfers: number | null; rounds: number | null; budget: number | null;
  lodging: string | null; notes: string | null; status: string; partner: string | null;
}

/** Package-quote requests: send each to a golf travel partner, then mark where it went and how it ended. */
function Leads() {
  const [leads, setLeads] = useState<Lead[] | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => { api<{ leads: Lead[]; missing?: boolean }>('/api/stats/leads').then((r) => { setLeads(r.leads); setMissing(!!r.missing); }).catch(() => setLeads([])); }, []);
  const save = async (l: Lead, patch: Partial<Lead>) => {
    setLeads((cur) => cur?.map((x) => (x.id === l.id ? { ...x, ...patch } : x)) || cur);
    await api('/api/stats/leads', { body: { id: l.id, ...patch } }).catch(() => {});
  };
  if (!leads) return null;
  const open = leads.filter((l) => l.status === 'new').length;
  return (
    <section className="section">
      <div className="section-head"><h2>Package quote requests</h2><span className="sub">{leads.length ? `${open} new · ${leads.filter((l) => l.status === 'won').length} won` : ''}</span></div>
      {missing ? <p className="sub">Run supabase/012_pass_and_leads.sql to start collecting these.</p> : !leads.length ? <p className="sub">None yet. Organizers ask from the trip’s Home tab.</p> : (
        <div className="list">
          {leads.map((l) => {
            const body = [`Golf package request from Foresome`, ``, `${l.name} (${l.email}${l.phone ? `, ${l.phone}` : ''})`, `Where: ${l.destination || 'TBD'}`, `When: ${l.start_date || 'TBD'}, ${l.nights || '?'} nights`, `Group: ${l.golfers || '?'} golfers, ${l.rounds || 0} rounds`, `Budget: ${l.budget ? `about $${l.budget} per person` : 'not given'}`, `Lodging: ${l.lodging || 'no preference'}`, l.notes ? `Notes: ${l.notes}` : ''].join('\n');
            return (
              <div className="row" key={l.id} style={{ alignItems: 'flex-start' }}>
                <div className="grow" style={{ minWidth: 0 }}>
                  <div className="row-title">{l.destination || 'Destination TBD'} · {l.golfers || '?'} golfers</div>
                  <div className="row-meta">{new Date(l.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · {l.name} · <a href={`mailto:${l.email}`}>{l.email}</a>{l.phone ? ` · ${l.phone}` : ''}</div>
                  <div className="row-meta">{l.start_date || 'Dates TBD'}{l.nights ? `, ${l.nights} nights` : ''} · {l.rounds || 0} rounds{l.budget ? ` · ~$${l.budget}/person` : ''}{l.lodging ? ` · ${l.lodging}` : ''}</div>
                  {l.notes && <div className="row-meta">“{l.notes}”</div>}
                  <div className="btn-row" style={{ marginTop: 6 }}>
                    <select aria-label="Status" value={l.status} onChange={(e) => save(l, { status: e.target.value })}>
                      {['new', 'sent', 'won', 'lost'].map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                    <input aria-label="Partner" placeholder="Sent to…" defaultValue={l.partner || ''} onBlur={(e) => { if (e.target.value !== (l.partner || '')) save(l, { partner: e.target.value }); }} style={{ maxWidth: 160 }} />
                    <a className="btn small ghost" href={`mailto:?subject=${encodeURIComponent(`Golf group: ${l.destination || 'trip'}, ${l.golfers || ''} golfers`)}&body=${encodeURIComponent(body)}`}>Forward</a>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
