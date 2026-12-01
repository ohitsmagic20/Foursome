import { after } from 'next/server';
import { db, logError } from '@/lib/server';
import { markPaid, tellGroup, verifyStripeSignature, type CheckoutSession } from '@/lib/pass';

export const dynamic = 'force-dynamic';

// Stripe → "checkout.session.completed": marks the trip paid even if the buyer closed the tab before coming back.
// In Stripe: Developers → Webhooks → add https://www.foresomes.net/api/stripe/webhook, then put its signing secret
// in Vercel as STRIPE_WEBHOOK_SECRET.
export async function POST(req: Request) {
  const body = await req.text();
  if (!verifyStripeSignature(body, req.headers.get('stripe-signature'), process.env.STRIPE_WEBHOOK_SECRET || '')) {
    return new Response('bad signature', { status: 400 });
  }
  try {
    const event = JSON.parse(body) as { type: string; data: { object: CheckoutSession } };
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const r = await markPaid(event.data.object);
      if (r?.fresh) {
        const { data: t } = await db().from('trips').select('code,name').eq('id', r.tripId).maybeSingle();
        if (t) after(() => tellGroup(r.tripId, t.code, t.name, event.data.object.metadata?.member_id || null).catch(() => {}));
      }
    }
  } catch (e) {
    await logError('server', `Stripe webhook: ${e instanceof Error ? e.message : String(e)}`, '/api/stripe/webhook').catch(() => {});
    return new Response('error', { status: 500 });
  }
  return new Response('ok');
}
