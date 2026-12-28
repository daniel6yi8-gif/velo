import { Controller, Get, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthController, AuthGuard } from './auth/auth';
import { Db } from './db';
import { Mailer } from './email';
import { InvoiceEvents } from './events';
import { CheckoutController, ExpiryJob, InvoicesController } from './invoices/invoices';
import { SettlementsController, SettlementService } from './settlement/settlement';
import { WebhooksController, WebhookWorker } from './webhooks/webhooks';

@Controller('health')
class HealthController {
  constructor(private db: Db) {}
  @Get()
  async health() {
    const t = Date.now();
    await this.db.query('SELECT 1');
    const db_ms = Date.now() - t;
    const r = await this.db.one(
      `SELECT (SELECT extract(epoch FROM now() - updated_at)::int FROM reconciler_state WHERE key = 'heartbeat') AS beat,
              (SELECT count(*)::int FROM settlements WHERE status = 'submitting' AND created_at < now() - interval '30 minutes') AS stuck`);
    // Always 200 while the API itself works: a platform health check must not restart the API because the reconciler is down.
    return { status: 'ok', db_ms, reconciler: r.beat === null ? 'unknown' : r.beat > 120 ? 'stale' : 'ok', reconciler_heartbeat_age_s: r.beat, settlements_stuck: r.stuck };
  }
}

@Module({
  imports: [ScheduleModule.forRoot(), ThrottlerModule.forRoot([{ ttl: 60_000, limit: 120 }])],
  controllers: [HealthController, AuthController, InvoicesController, CheckoutController, WebhooksController, SettlementsController],
  providers: [Db, Mailer, InvoiceEvents, AuthGuard, ExpiryJob, WebhookWorker, SettlementService, { provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
