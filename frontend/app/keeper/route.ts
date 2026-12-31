import { createHash, timingSafeEqual } from 'node:crypto';
import { getJob, hireHelper, ledgerTime, openJobs, overdue, settleOverdue } from '../../lib/jobs';
import { payOut } from '../../lib/payout';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Run daily by vercel.json: pays out jobs that ran out of time while no one had the page open. Holds no key that can move money. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !same(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response(null, { status: 404 });
  const stop = Date.now() + 50_000;
  try {
    const ids = await openJobs(), now = await ledgerTime();
    const done = await payOut(ids, { due: async (id) => { const j = await getJob(id); return !!j && !!overdue(j, now); }, hire: hireHelper, settle: settleOverdue, stop });
    console.log('keeper', { closed: done.closed.length, failed: done.failed, left: done.left });
    // Anything unpaid is an error, so the platform's failure alerts see it. The next run tries again.
    return Response.json(done, { status: done.failed.length || done.left ? 500 : 200 });
  } catch (e) { console.error('keeper', e); return Response.json({ error: 'could not list jobs' }, { status: 502 }); }
}
