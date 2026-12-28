import { isPrivateIp } from './ssrf';
test.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1', 'nonsense'])('%s is private', (ip) => expect(isPrivateIp(ip)).toBe(true));
test.each(['8.8.8.8', '1.1.1.1', '2606:4700:4700::1111'])('%s is public', (ip) => expect(isPrivateIp(ip)).toBe(false));

import { createServer } from 'http';
import { AddressInfo } from 'net';
import { assertPublicUrl, postPublic } from './ssrf';
test.each(['::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', '224.0.0.1', '198.18.0.1'])('%s is refused', (ip) => expect(isPrivateIp(ip)).toBe(true));
test.each(['http://example.com', 'https://localhost', 'https://127.0.0.1', 'https://[::1]', 'https://2130706433'])('%s is not a public https URL', (u) => expect(assertPublicUrl(u)).rejects.toThrow());
test('postPublic refuses private targets, does not follow redirects, and times out', async () => {
  let hits = 0;
  const s = createServer((req, res) => { hits++; if (req.url === '/slow') return; res.writeHead(302, { location: '/again' }).end(); }).listen(0);
  const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  await expect(postPublic(url.replace('http', 'https'), {}, '{}')).rejects.toThrow('private');
  expect(hits).toBe(0);
  expect(await postPublic(url, {}, '{}', { allowPrivate: true })).toBe(302);
  expect(hits).toBe(1);
  await expect(postPublic(`${url}/slow`, {}, '{}', { allowPrivate: true, timeoutMs: 100 })).rejects.toThrow('timed out');
  s.closeAllConnections(); s.close();
});
