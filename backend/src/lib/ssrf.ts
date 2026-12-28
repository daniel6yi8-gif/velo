import { lookup } from 'dns/promises';
import { request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import { BlockList, isIP, LookupFunction } from 'net';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4');
// 64:ff9b::/96 (NAT64) and 2002::/16 (6to4) embed an IPv4 address, so they can reach the ranges above.
for (const [net, bits] of [['::', 96], ['64:ff9b::', 96], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]] as const) blocked.addSubnet(net, bits, 'ipv6');

export function isPrivateIp(ip: string): boolean {
  const fam = isIP(ip);
  if (fam === 6 && /^::ffff:/i.test(ip)) {
    const v4 = ip.slice(7);
    return isIP(v4) !== 4 || blocked.check(v4, 'ipv4'); // the hex spelling (::ffff:7f00:1) is refused outright
  }
  return fam === 0 || blocked.check(ip, fam === 4 ? 'ipv4' : 'ipv6');
}

async function resolvePublic(host: string) {
  const addrs = await lookup(host.replace(/^\[|\]$/g, ''), { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error('webhook URL resolves to a private address');
  return addrs;
}

/** Throws unless every resolved address of the URL's host is public. */
export async function assertPublicUrl(url: string): Promise<void> {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('webhook URL must be https');
  await resolvePublic(u.hostname);
}

/** POST that connects only to the address it just checked (no DNS-rebinding window) and never follows redirects. Resolves to the HTTP status. */
export async function postPublic(url: string, headers: Record<string, string>, body: string, opts: { allowPrivate?: boolean; timeoutMs?: number } = {}): Promise<number> {
  const u = new URL(url);
  let pinned: LookupFunction | undefined;
  if (!opts.allowPrivate) {
    if (u.protocol !== 'https:') throw new Error('webhook URL must be https');
    const addrs = await resolvePublic(u.hostname);
    pinned = (_host, o, cb) => (o.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family));
  }
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? httpsRequest : httpRequest)(u, {
      method: 'POST', lookup: pinned, agent: false, signal: AbortSignal.timeout(opts.timeoutMs ?? 10_000),
      headers: { ...headers, 'content-length': String(Buffer.byteLength(body)) },
    }, (res) => {
      resolve(res.statusCode ?? 0);
      res.destroy(); // only the status matters; don't read an endless body
    });
    req.on('error', (e) => reject(e.name === 'AbortError' || e.name === 'TimeoutError' ? new Error('timed out') : e));
    req.end(body);
  });
}
