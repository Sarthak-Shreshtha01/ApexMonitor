import { getRedis } from '@infrastructure/redis';
import { INSTANCE_ID } from '@shared/instance';
import { AutopayService } from '@modules/billing/autopay.service';

export const BILLING_TICK_MS = 5 * 60_000;
/** One replica runs each pass; the lock expires on its own. */
export const BILLING_LOCK_KEY = 'billing:tick';

/** AutoPay renewals, debits, status checks and dunning (see AutopayService.tick). */
export class BillingWorker {
  private interval: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly service = new AutopayService()) {}

  start(): void {
    console.log('👷 [Worker] BillingWorker started, every 5 min');
    this.interval = setInterval(() => void this.runOnce(), BILLING_TICK_MS);
    void this.runOnce();
  }

  stop(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
  }

  isBusy(): boolean {
    return this.running;
  }

  async runOnce(): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      const won = await getRedis().set(BILLING_LOCK_KEY, INSTANCE_ID, 'PX', BILLING_TICK_MS - 10_000, 'NX');
      if (won !== 'OK') return false;
      await this.service.tick();
      return true;
    } catch (error) {
      console.error('❌ [BillingWorker] pass failed:', (error as Error).message);
      return false;
    } finally {
      this.running = false;
    }
  }
}
