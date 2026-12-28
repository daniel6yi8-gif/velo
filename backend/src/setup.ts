import { ArgumentsHost, BadRequestException, Catch } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config';

/** Postgres class 22 = the client sent data the column can't hold (NUL bytes, impossible dates). That is a 400, not a 500. */
@Catch()
class Errors extends BaseExceptionFilter {
  catch(e: unknown, host: ArgumentsHost) {
    const code = (e as { code?: unknown } | null)?.code;
    super.catch(typeof code === 'string' && /^22\w{3}$/.test(code) ? new BadRequestException('invalid input') : e, host);
  }
}

/** Everything main.ts and the integration tests must share. */
export function setup(app: NestExpressApplication) {
  const c = config();
  app.set('trust proxy', c.TRUST_PROXY);
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: c.CORS_ORIGINS.split(',').map((s) => s.trim()), credentials: true });
  app.useGlobalFilters(new Errors(app.getHttpAdapter()));
  return app;
}
