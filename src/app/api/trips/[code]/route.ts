import { calendarKey, db, handle, loadState, memberFromRequest, tripByCode } from '@/lib/server';
import { settleDeadlines } from '@/lib/deadlines';
import { tripPreview } from '@/lib/preview';
import { passInfo } from '@/lib/pass';

export const dynamic = 'force-dynamic';

// Everything the trip screen needs, for people on the trip. Anyone else with the link only sees
// the trip name, who's going (first names) and what's settled, so budgets and votes stay private.
export function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  return handle(async () => {
    const { code } = await params;
    const trip = await tripByCode(code);
    const me = await memberFromRequest(req, trip.id);
    if (!me) {
      return Response.json({
        trip: { id: '', code: trip.code, name: trip.name, nights: trip.nights, food: 0 },
        members: [], options: [], votes: [], meId: null,
        preview: await tripPreview(trip),
      }, { headers: { 'Cache-Control': 'no-store' } });
    }
    await settleDeadlines(trip).catch(() => false); // a passed voting deadline locks the leader
    const state = await loadState(trip, me);
    const { data: t } = await db().from('members').select('token').eq('id', me.id).single();
    // When the organizer last asked for a package quote (the table may not exist yet).
    const quote = me.is_organizer ? await db().from('leads').select('created_at').eq('trip_id', trip.id).order('created_at', { ascending: false }).limit(1) : null;
    const quoteAt = quote && !quote.error ? quote.data?.[0]?.created_at : undefined;
    return Response.json({ ...state, trip: { ...state.trip, pass: state.trip.pass ? { paid_at: state.trip.pass.paid_at, by: state.trip.pass.by } : state.trip.pass }, passInfo: passInfo(trip), quoteAt, calKey: t ? calendarKey(t.token) : undefined }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
