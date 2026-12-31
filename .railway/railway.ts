// Railway project definition. Preview with `railway config plan`; see DEPLOY.md.
// preserve() = the value lives only in Railway (set it before applying), never in git.
import { defineRailway, github, postgres, preserve, project, service } from 'railway/iac';

export default defineRailway(() => {
  const source = github('daniel6yi8-gif/velo', { branch: 'main' });
  const docker = (dir: string, ...extra: string[]) => ({
    builder: 'DOCKERFILE' as const,
    dockerfilePath: `${dir}/Dockerfile`,
    watchPatterns: [`${dir}/**`, ...extra],
  });

  const db = postgres('Postgres');
  const chain = {
    DATABASE_URL: db.env.DATABASE_URL,
    HORIZON_URL: 'https://horizon-testnet.stellar.org',
    TREASURY_PUBLIC_KEY: preserve(),
    USDC_ASSET_CODE: 'USDC',
    USDC_ASSET_ISSUER: preserve(),
  };

  // No public domain: browsers and merchants' servers reach it through web at /api.
  const api = service('api', {
    source,
    build: docker('backend', 'db/**'),
    preDeploy: 'node dist/migrate.js',
    healthcheck: '/health',
    replicas: 1,
    env: {
      ...chain,
      NODE_ENV: 'production',
      PORT: '3001',
      STELLAR_NETWORK: 'testnet',
      TRUST_PROXY: '1',
      PAY_URL: preserve(),
      CORS_ORIGINS: preserve(),
      JWT_SECRET: preserve(),
      DATA_ENC_KEY: preserve(),
      TREASURY_SECRET: preserve(),
      RESEND_API_KEY: preserve(),
      EMAIL_FROM: preserve(),
    },
  });

  const reconciler = service('reconciler', {
    source,
    build: docker('reconciler'),
    replicas: 1,
    env: chain,
  });

  const web = service('web', {
    source,
    build: docker('frontend'),
    healthcheck: '/docs',
    env: { PORT: '3000', API_URL: 'http://api.railway.internal:3001', SITE_URL: preserve(), CRON_SECRET: preserve(), NEXT_PUBLIC_STELLAR_NETWORK: 'testnet' },
  });

  return project('velo', { resources: [db, api, reconciler, web] });
});
