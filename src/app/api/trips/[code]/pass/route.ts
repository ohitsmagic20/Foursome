import { after } from 'next/server';
import { handle, HttpError, memberFromRequest, rateLimit, tripByCode } from '@/lib/server';
import { markPaid, passInfo, stripe, tellGroup, type CheckoutSession } from '@/lib/pass';
import { APP_URL } from '@/lib/email';

export const dynamic = 'force-dynamic';

// Start paying for the Trip Pass: anyone on the trip can buy it, for everyone. Returns Stripe's checkout page.
export function POST(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const trip = await tripByCode(code);
    const me = await memberFromRequest(req, trip.id, true);
    const p = passInfo(trip);
    if (!p) throw new HttpError(400, 'Payments aren’t switched on.');
    if (p.unlocked) throw new HttpError(400, 'This trip already has the Trip Pass.');
    if (trip.pass === undefined) throw new HttpError(503, 'The Trip Pass needs a quick database update. The app owner has been told.');
    await rateLimit(`pass:${trip.id}`, 10, 60, 'Too many tries. Wait a bit and try again.');
    const back = `${APP_URL}/t/${trip.code}`;
    const form: Record<string, string> = {
      mode: 'payment',
      'line_items[0][quantity]': '1',
      'line_items[0][price_data][currency]': 'usd',
      'line_items[0][price_data][unit_amount]': String(p.price),
      'line_items[0][price_data][product_data][name]': `Trip Pass: ${trip.name}`.slice(0, 120),
      'line_items[0][price_data][product_data][description]': 'Unlocks the cup, side games, the one-pager and the recap for everyone on this trip.',
      client_reference_id: trip.id,
      'metadata[trip_id]': trip.id,
      'metadata[trip_code]': trip.code,
      'metadata[member_id]': me.id,
      'payment_intent_data[metadata][trip_id]': trip.id,
      success_url: `${back}?pass={CHECKOUT_SESSION_ID}#trip`,
      cancel_url: `${back}#trip`,
      allow_promotion_codes: 'true',
    };
    if (process.env.STRIPE_AUTOMATIC_TAX === '1') form['automatic_tax[enabled]'] = 'true';
    const s = await stripe<CheckoutSession>('checkout/sessions', form);
    if (!s.url) throw new HttpError(502, 'The payment page couldn’t be opened.');
    return Response.json({ url: s.url });
  });
}

// Back from Stripe with ?pass=cs_…: confirm the payment straight away (the webhook may still be on its way).
export function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const trip = await tripByCode(code);
    await memberFromRequest(req, trip.id, true);
    const id = new URL(req.url).searchParams.get('session') || '';
    if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(id)) throw new HttpError(400, 'Unknown payment.');
    const s = await stripe<CheckoutSession>(`checkout/sessions/${id}`);
    if ((s.metadata?.trip_id || s.client_reference_id) !== trip.id) throw new HttpError(400, 'That payment is for a different trip.');
    const r = await markPaid(s);
    if (r?.fresh) after(() => tellGroup(trip.id, trip.code, trip.name, s.metadata?.member_id || null).catch(() => {}));
    return Response.json({ paid: !!r });
  });
}
