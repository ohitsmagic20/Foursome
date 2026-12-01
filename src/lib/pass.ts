import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { PassInfo, Trip } from './shared';
import { db, HttpError } from './server';
import { notify } from './push';

/**
 * The Trip Pass: one payment per trip, through Stripe Checkout, unlocks the extras for everyone on it.
 * Switched on by STRIPE_SECRET_KEY. Without it, payments are off and everything stays open.
 */
const key = () => (process.env.STRIPE_SECRET_KEY || '').trim();
export const passPrice = (): number => (key() ? Math.max(100, Math.round(Number(process.env.TRIP_PASS_PRICE_CENTS) || 2900)) : 0);
// Trips started before payments launched stay free: nobody loses what they had.
const launch = () => Date.parse(process.env.TRIP_PASS_START || '2026-12-02T06:00:00Z');
// Trips the owner gives away (friends, partners, press): comma-separated trip codes.
const comped = () => (process.env.TRIP_PASS_COMP || '').split(',').map((c) => c.trim()).filter(Boolean);

export function passInfo(trip: Trip): PassInfo | undefined {
  const price = passPrice();
  if (!price) return undefined;
  if (trip.pass?.paid_at) return { price, unlocked: true, why: 'paid' };
  if (comped().includes(trip.code)) return { price, unlocked: true, why: 'owner' };
  if (trip.created_at && Date.parse(trip.created_at) < launch()) return { price, unlocked: true, why: 'early' };
  return { price, unlocked: false };
}

export function requirePass(trip: Trip, what: string) {
  const p = passInfo(trip);
  if (p && !p.unlocked) throw new HttpError(402, `${what} is part of the Trip Pass. Unlock it on Home.`);
}

/** Stripe's API, form-encoded (no SDK). */
export async function stripe<T>(path: string, form?: Record<string, string>): Promise<T> {
  if (!key()) throw new HttpError(503, 'Payments aren’t set up yet.');
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: form ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${key()}`, ...(form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
    body: form ? new URLSearchParams(form).toString() : undefined,
    cache: 'no-store',
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error('stripe', path, res.status, json?.error?.message);
    throw new HttpError(502, 'The payment page couldn’t be opened. Try again in a minute.');
  }
  return json as T;
}

export interface CheckoutSession {
  id: string; url?: string; payment_status: string; amount_total?: number;
  metadata?: Record<string, string>; client_reference_id?: string;
}

/** Record a paid session on its trip. Safe to call twice (the return page and the webhook both do). */
export async function markPaid(s: CheckoutSession): Promise<{ tripId: string; fresh: boolean } | null> {
  const tripId = s.metadata?.trip_id || s.client_reference_id || '';
  if (s.payment_status !== 'paid' || !tripId) return null;
  const { data: trip } = await db().from('trips').select('id,pass').eq('id', tripId).maybeSingle();
  if (!trip) return null;
  if ((trip.pass as { paid_at?: string } | null)?.paid_at) return { tripId, fresh: false };
  const pass = { paid_at: new Date().toISOString(), by: s.metadata?.member_id || null, session: s.id, amount: s.amount_total ?? undefined };
  const r = await db().from('trips').update({ pass }).eq('id', tripId).is('pass', null);
  if (r.error) throw r.error;
  return { tripId, fresh: true };
}

/** Check a webhook really came from Stripe (Stripe-Signature: t=…,v1=…), within 5 minutes. */
export function verifyStripeSignature(body: string, header: string | null, secret: string): boolean {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]).filter((p) => p.length === 2));
  const t = Number(parts.t);
  if (!t || Math.abs(Date.now() / 1000 - t) > 300) return false;
  const want = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  const sigs = header.split(',').filter((p) => p.startsWith('v1=')).map((p) => p.slice(3));
  return sigs.some((sig) => sig.length === want.length && timingSafeEqual(Buffer.from(sig), Buffer.from(want)));
}

/** Tell everyone else on the trip that the pass is unlocked. */
export async function tellGroup(tripId: string, code: string, name: string, buyer: string | null) {
  const { data: members } = await db().from('members').select('id,name').eq('trip_id', tripId);
  const who = (members || []).find((m) => m.id === buyer)?.name?.split(/\s+/)[0] || 'Someone';
  const others = (members || []).map((m) => m.id).filter((id) => id !== buyer);
  await notify(tripId, others, { title: name, body: `${who} got the Trip Pass. The cup, side games, the one-pager and the recap are unlocked for everyone.`, url: `/t/${code}#trip`, tag: 'pass' });
}
