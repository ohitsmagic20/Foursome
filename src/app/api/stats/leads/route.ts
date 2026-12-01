import { profileFromRequest } from '@/lib/auth';
import { isOwner } from '@/lib/owner';
import { db, handle, HttpError } from '@/lib/server';

export const dynamic = 'force-dynamic';

const STATUSES = ['new', 'sent', 'won', 'lost'];

// For the app owner: package-quote requests, and marking where each one went.
export function GET(req: Request) {
  return handle(async () => {
    const me = await profileFromRequest(req, true);
    if (!isOwner(me.email)) throw new HttpError(403, 'Only the app owner can see this.');
    const { data, error } = await db().from('leads').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) return Response.json({ leads: [], missing: /leads/.test(error.message) });
    return Response.json({ leads: data || [] });
  });
}

export function POST(req: Request) {
  return handle(async () => {
    const me = await profileFromRequest(req, true);
    if (!isOwner(me.email)) throw new HttpError(403, 'Only the app owner can change this.');
    const b = (await req.json().catch(() => ({}))) as { id?: string; status?: string; partner?: string };
    if (!b.id) throw new HttpError(400, 'Which request?');
    const upd: Record<string, string | null> = {};
    if (b.status && STATUSES.includes(b.status)) upd.status = b.status;
    if (typeof b.partner === 'string') upd.partner = b.partner.trim().slice(0, 80) || null;
    const r = await db().from('leads').update(upd).eq('id', b.id);
    if (r.error) throw r.error;
    return Response.json({ ok: true });
  });
}
