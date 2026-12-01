import { describe, expect, it } from 'vitest';
import { REGIONS, TEMPLATES, regionOf, templateCost } from '@/data/templates';

describe('trip ideas', () => {
  it('has unique slugs and a destination with a comma (city, region)', () => {
    const slugs = TEMPLATES.map((t) => t.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const t of TEMPLATES) expect(t.destination).toMatch(/^[^,]+, .+$/);
  });

  it('keeps every fee sane and every round inside the trip', () => {
    for (const t of TEMPLATES) {
      for (const r of t.rounds) {
        expect(r.fee.low, `${t.slug} ${r.course}`).toBeGreaterThan(0);
        expect(r.fee.low, `${t.slug} ${r.course}`).toBeLessThanOrEqual(r.fee.high);
        expect(r.day).toBeGreaterThanOrEqual(1);
        expect(r.day, `${t.slug} ${r.course}`).toBeLessThanOrEqual(t.nights + 1);
        expect(r.time).toMatch(/^\d{1,2}:\d{2} (AM|PM)$/);
      }
      expect(t.lodging.perNight.low).toBeLessThanOrEqual(t.lodging.perNight.high);
      expect(t.sources.length).toBeGreaterThan(0);
      for (const s of t.sources) expect(s.url).toMatch(/^https:\/\//);
      expect(templateCost(t).total[0]).toBeGreaterThan(0);
    }
  });

  it('puts every idea in a region', () => {
    for (const t of TEMPLATES) expect(REGIONS).toContain(regionOf(t));
    expect(regionOf(TEMPLATES.find((t) => t.slug === 'st-andrews')!)).toBe('Abroad');
    expect(regionOf(TEMPLATES.find((t) => t.slug === 'palm-springs')!)).toBe('Desert Southwest');
  });
});
