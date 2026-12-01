import { describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import { freeCupRound, hasPass } from '@/lib/shared';

describe('trip pass', () => {
  it('is open when payments are off, and follows the server otherwise', () => {
    expect(hasPass({})).toBe(true);
    expect(hasPass({ passInfo: { price: 2900, unlocked: false } })).toBe(false);
    expect(hasPass({ passInfo: { price: 2900, unlocked: true, why: 'paid' } })).toBe(true);
  });
  it('scores the earliest cup round for free', () => {
    const rounds = [
      { id: 'r3', data: { day: 3, time: '8:00 AM' } },
      { id: 'r2b', data: { day: 2, time: '1:30 PM' } },
      { id: 'r2a', data: { day: 2, time: '8:10 AM' } },
    ];
    const cup = { matches: [{ round: 'r3' }, { round: 'r2b' }, { round: 'r2a' }] } as never;
    expect(freeCupRound(cup, rounds)).toBe('r2a');
    expect(freeCupRound({ matches: [{ round: 'r3' }] } as never, rounds)).toBe('r3');
    expect(freeCupRound(null, rounds)).toBeNull();
  });
});

describe('trip pass on the server', async () => {
  const { createHmac } = await import('node:crypto');
  const { passInfo, verifyStripeSignature } = await import('@/lib/pass');
  const trip = (extra = {}) => ({ id: 't', code: 'abc', name: 'T', nights: 3, food: 0, created_at: '2027-01-05T00:00:00Z', ...extra });

  it('is off without a Stripe key; on with one; early trips and paid trips are open', () => {
    delete process.env.STRIPE_SECRET_KEY;
    expect(passInfo(trip())).toBeUndefined();
    process.env.STRIPE_SECRET_KEY = 'sk_test_x';
    expect(passInfo(trip())).toEqual({ price: 2900, unlocked: false });
    expect(passInfo(trip({ created_at: '2026-11-01T00:00:00Z' }))?.why).toBe('early');
    expect(passInfo(trip({ pass: { paid_at: '2027-01-06T00:00:00Z', by: null } }))?.why).toBe('paid');
    process.env.TRIP_PASS_COMP = 'zzz, abc';
    expect(passInfo(trip())?.why).toBe('owner');
    delete process.env.TRIP_PASS_COMP;
    delete process.env.STRIPE_SECRET_KEY;
  });

  it('accepts only webhooks Stripe signed recently', () => {
    const body = '{"type":"checkout.session.completed"}';
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', 'whsec_1').update(`${t}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_1')).toBe(true);
    expect(verifyStripeSignature(body, `t=${t},v1=${sig}`, 'whsec_2')).toBe(false);
    expect(verifyStripeSignature(body + ' ', `t=${t},v1=${sig}`, 'whsec_1')).toBe(false);
    const old = t - 600;
    const oldSig = createHmac('sha256', 'whsec_1').update(`${old}.${body}`).digest('hex');
    expect(verifyStripeSignature(body, `t=${old},v1=${oldSig}`, 'whsec_1')).toBe(false);
    expect(verifyStripeSignature(body, null, 'whsec_1')).toBe(false);
  });
});
