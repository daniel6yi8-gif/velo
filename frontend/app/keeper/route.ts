import { createHash, timingSafeEqual } from 'node:crypto';
import { getJob, ledgerTime, openJobs, overdue, settleOverdue } from '../../lib/jobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Run daily by vercel.json: pays out jobs that ran out of time while no one had the page open. Holds no key that can move money. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !same(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response(null, { status: 404 });
  const stop = Date.now() + 45_000;
  const closed: string[] = [], failed: string[] = [];
  let left = 0;
  try {
    for (const id of await openJobs()) {
      if (Date.now() > stop) { left++; continue; }
      try {
        const [job, now] = await Promise.all([getJob(id), ledgerTime()]);
        if (!job || !overdue(job, now)) continue;
        await settleOverdue(id); closed.push(id);
      } catch { failed.push(id); }
    }
  } catch (e) {
    console.error('keeper', e);
    return Response.json({ error: 'could not list jobs' }, { status: 502 });
  }
  console.log('keeper', { closed: closed.length, failed, left });
  return Response.json({ closed, failed, left }, { status: failed.length ? 500 : 200 });
}
