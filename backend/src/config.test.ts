import { Keypair } from '@stellar/stellar-sdk';
import { parseEnv } from './config';

const kp = Keypair.random();
const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32), DATA_ENC_KEY: Buffer.alloc(32).toString('base64'), TREASURY_PUBLIC_KEY: kp.publicKey(), USDC_ASSET_ISSUER: kp.publicKey() };
const problem = (env: Record<string, string>) => parseEnv({ ...base, ...env }).error?.issues.map((i) => i.path[0]);

test('WEBHOOK_ALLOW_PRIVATE=false really is false', () => {
  expect(parseEnv({ ...base, WEBHOOK_ALLOW_PRIVATE: 'false' }).data?.WEBHOOK_ALLOW_PRIVATE).toBe(false);
  expect(parseEnv({ ...base, WEBHOOK_ALLOW_PRIVATE: 'true' }).data?.WEBHOOK_ALLOW_PRIVATE).toBe(true);
});
test('empty values count as unset', () => expect(problem({ COOKIE_DOMAIN: '', RESEND_API_KEY: '', EMAIL_FROM: '', TREASURY_SECRET: '' })).toBeUndefined());
test.each([
  ['treasury secret on mainnet', { STELLAR_NETWORK: 'mainnet', TREASURY_SECRET: kp.secret() }, 'TREASURY_SECRET'],
  ['treasury secret of another account', { TREASURY_SECRET: Keypair.random().secret() }, 'TREASURY_SECRET'],
  ['private webhooks in production', { NODE_ENV: 'production', WEBHOOK_ALLOW_PRIVATE: 'true' }, 'WEBHOOK_ALLOW_PRIVATE'],
  ['half-configured email', { RESEND_API_KEY: 're_x' }, 'EMAIL_FROM'],
  ['the public placeholder secret', { JWT_SECRET: 'replace-with-openssl-rand-hex-32' }, 'JWT_SECRET'],
  ['placeholder treasury', { TREASURY_PUBLIC_KEY: 'G...' }, 'TREASURY_PUBLIC_KEY'],
])('refuses %s', (_n, env, path) => expect(problem(env)).toContain(path));
