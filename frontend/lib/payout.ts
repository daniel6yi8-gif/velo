type Steps = { due(id: string): Promise<boolean>; hire(): Promise<string>; settle(id: string, helper: string): Promise<void>; stop: number; pause?: number };

/** Pays due jobs while still looking for more, so a long list can't use up the time before anyone is paid.
    `stop` is when the caller must answer. Whatever is unpaid or unchecked by then is reported, never hidden. */
export async function payOut(ids: string[], { due, hire, settle, stop, pause = 1500 }: Steps) {
  const closed: string[] = [], failed: string[] = [], queue: string[] = [];
  const open = new Set(ids); // not yet known to be paid, failed or not due
  let looking = true;
  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
  const look = async () => {
    for (let i = 0; i < ids.length && Date.now() < stop; i += 10) {
      await Promise.all(ids.slice(i, i + 10).map(async (id) => {
        try { if (await due(id)) queue.push(id); else open.delete(id); } catch { failed.push(id); open.delete(id); }
      }));
    }
    looking = false;
  };
  // Each worker has its own account, because one account can only send one transaction at a time.
  const worker = async () => {
    let helper: string | undefined, refused = 0;
    while (Date.now() < stop && (looking || queue.length)) {
      if (!queue.length) { await sleep(Math.min(100, pause)); continue; }
      if (!helper) {
        try { helper = await hire(); } catch { if (++refused >= 3) return; await sleep(pause * refused); }
        continue; // another worker may have taken the job meanwhile
      }
      const id = queue.shift()!;
      try { await settle(id, helper); closed.push(id); } catch { failed.push(id); }
      open.delete(id);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((r) => { timer = setTimeout(r, Math.max(0, stop - Date.now())); });
  await Promise.race([Promise.all([look(), ...Array.from({ length: 4 }, worker)]), late]);
  clearTimeout(timer);
  return { closed: [...closed], failed: [...failed], left: open.size };
}
