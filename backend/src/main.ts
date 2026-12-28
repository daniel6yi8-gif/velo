import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { config } from './config';
import { setup } from './setup';

async function bootstrap() {
  const c = config();
  // forceCloseConnections: open checkout SSE streams would otherwise block shutdown on every deploy.
  const app = setup(await NestFactory.create<NestExpressApplication>(AppModule, { forceCloseConnections: true }));
  app.enableShutdownHooks();
  await app.listen(c.PORT);
  console.log(`velo api listening on :${c.PORT} (${c.STELLAR_NETWORK})`);
  if (!c.RESEND_API_KEY) console.warn('RESEND_API_KEY not set: password reset emails are not sent');
}
void bootstrap();
