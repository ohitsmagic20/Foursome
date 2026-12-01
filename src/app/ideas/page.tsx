import type { Metadata } from 'next';
import { REGIONS, TEMPLATES, regionOf } from '@/data/templates';
import { IdeaCard } from '@/components/IdeaCards';
import { sharedIdeas } from '@/lib/ideas';

export const revalidate = 600;

export const metadata: Metadata = {
  title: 'Golf trip ideas · Foresome',
  description: `${TEMPLATES.length} ready-made golf trip itineraries with courses, tee times and estimated costs: Pinehurst, Myrtle Beach, Scottsdale, Las Vegas, TPC Sawgrass, Bandon Dunes, Kohler, St Andrews, Ireland and more.`,
};

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, '-');

export default async function Ideas() {
  const shared = await sharedIdeas(30).catch(() => []);
  const groups = REGIONS.map((r) => [r, TEMPLATES.filter((t) => regionOf(t) === r)] as const).filter(([, list]) => list.length > 0);
  return (
    <div className="app no-tabs">
      <header className="top">
        <div style={{ minWidth: 0 }}>
          <a className="eyebrow" href="/" style={{ textDecoration: 'none' }}>‹ Foresome</a>
          <h1>Golf trip ideas</h1>
          <p className="sub" style={{ marginTop: 6 }}>Ready-made itineraries with real courses, tee times and estimated costs. Start one and your group votes on the details.</p>
        </div>
      </header>
      <nav className="chip-row idea-regions" aria-label="Regions">
        {groups.map(([region, list]) => <a key={region} className="chip" href={`#${slugify(region)}`}>{region} <span className="row-meta">{list.length}</span></a>)}
      </nav>
      <main>
        {groups.map(([region, list]) => (
          <section key={region} id={slugify(region)} className="idea-region">
            <h2>{region}</h2>
            <div className="idea-grid">{list.map((t) => <IdeaCard key={t.slug} t={t} />)}</div>
          </section>
        ))}
      </main>
      {shared.length > 0 && (
        <section className="section" style={{ marginTop: 28 }}>
          <h2>Shared by Foresome groups</h2>
          <div className="idea-grid">{shared.map((t) => <IdeaCard key={t.slug} t={t} />)}</div>
        </section>
      )}
      <p className="hint" style={{ marginTop: 20 }}>Prices are per golfer and change by season. Each idea lists where its prices came from and when.</p>
      <p className="hint">Want lodging and golf booked together? <a href="/packages">See stay & play packages</a>.</p>
    </div>
  );
}
