import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { z } from 'zod';

// z.coerce.boolean() turns the string "false" into true, which silently disabled the SSRF guard.
const flag = z.enum(['true', 'false']).default('false').transform((v) => v === 'true');
const publicKey = z.string().refine((v) => StrKey.isValidEd25519PublicKey(v), 'must be a G... Stellar public key');

export const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3001),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32).refine((v) => !v.startsWith('replace-with'), 'is still the placeholder; run openssl rand -hex 32'),
  DATA_ENC_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  COOKIE_DOMAIN: z.string().optional(),
  PAY_URL: z.string().url().default('http://localhost:3000').transform((v) => v.replace(/\/$/, '')),
  // Number of proxies in front of the API. Wrong value = everyone shares one rate limit (too low) or clients can spoof their IP (too high).
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  STELLAR_NETWORK: z.enum(['testnet', 'mainnet']).default('testnet'),
  HORIZON_URL: z.string().url().default('https://horizon-testnet.stellar.org').transform((v) => v.replace(/\/$/, '')),
  TREASURY_PUBLIC_KEY: publicKey,
  // shortcut: treasury secret in env is fine for testnet only; mainnet needs a KMS / native multisig signer.
  TREASURY_SECRET: z.string().optional(),
  USDC_ASSET_CODE: z.string().default('USDC'),
  USDC_ASSET_ISSUER: publicKey,
  BLOCKED_ADDRESSES: z.string().default(''),
  WEBHOOK_ALLOW_PRIVATE: flag,
  SETTLEMENT_MIN_USDC: z.string().regex(/^\d+(\.\d{1,7})?$/).default('1'),
  RESEND_API_KEY: z.string().optional(),
  EMAIL_FROM: z.string().optional(),
}).superRefine((c, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (c.TREASURY_SECRET) {
    if (c.STELLAR_NETWORK === 'mainnet') bad('TREASURY_SECRET', 'refusing to start: a secret in env is testnet-only');
    else if (!StrKey.isValidEd25519SecretSeed(c.TREASURY_SECRET)) bad('TREASURY_SECRET', 'must be an S... Stellar secret');
    else if (Keypair.fromSecret(c.TREASURY_SECRET).publicKey() !== c.TREASURY_PUBLIC_KEY) bad('TREASURY_SECRET', 'does not match TREASURY_PUBLIC_KEY');
  }
  if (c.NODE_ENV === 'production' && c.WEBHOOK_ALLOW_PRIVATE) bad('WEBHOOK_ALLOW_PRIVATE', 'must be false in production');
  if (Boolean(c.RESEND_API_KEY) !== Boolean(c.EMAIL_FROM)) bad('EMAIL_FROM', 'set RESEND_API_KEY and EMAIL_FROM together');
});

export type Config = z.infer<typeof schema>;

/** `KEY=` in an env file means unset. */
export const parseEnv = (env: NodeJS.ProcessEnv) => schema.safeParse(Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')));

let cached: Config | undefined;
export function config(): Config {
  if (!cached) {
    const parsed = parseEnv(process.env);
    if (!parsed.success) {
      console.error('Invalid environment:', parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
      process.exit(1);
    }
    cached = parsed.data;
  }
  return cached;
}
