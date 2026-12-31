import { createHash, timingSafeEqual } from 'node:crypto';
import { getJob, hireHelper, ledgerTime, openJobs, overdue, settleOverdue } from '../../lib/jobs';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** Run daily by vercel.json: pays out jobs that ran out of time while no one had the page open. Holds no key that can move money. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !same(req.headers.get('authorization') ?? '', `Bearer ${secret}`)) return new Response(null, { status: 404 });
  const stop = Date.now() + 50_000;
  const closed: string[] = [], failed: string[] = [];
  const due: string[] = [];
  try {
    const ids = await openJobs(), now = await ledgerTime();
    for (let i = 0; i < ids.length; i += 10) {
      const found = await Promise.all(ids.slice(i, i + 10).map(async (id) => { try { const j = await getJob(id); return j && overdue(j, now) ? id : null; } catch { failed.push(id); return null; } }));
      due.push(...found.filter((id) => id !== null));
    }
    // Each worker has its own account, because one account can only send one transaction at a time.
    const next = [...due].reverse();
    const work = Promise.all(Array.from({ length: Math.min(4, next.length) }, async () => {
      const helper = await hireHelper();
      for (let id; Date.now() < stop - 12_000 && (id = next.pop());) {
        try { await settleOverdue(id, helper); closed.push(id); } catch { failed.push(id); }
      }
    }));
    await Promise.race([work, new Promise((r) => setTimeout(r, Math.max(0, stop - Date.now())))]);
  } catch (e) { console.error('keeper', e); if (!due.length) return Response.json({ error: 'could not list or start' }, { status: 502 }); }
  const left = due.filter((id) => !closed.includes(id) && !failed.includes(id)).length;
  console.log('keeper', { closed: closed.length, failed, left });
  // Anything unpaid is an error, so the platform's failure alerts see it. The next run tries again.
  return Response.json({ closed, failed, left }, { status: failed.length || left ? 500 : 200 });
}
