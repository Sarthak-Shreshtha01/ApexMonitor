import mongoose from 'mongoose';
import { getPg } from '@infrastructure/db/postgres';
import { getRedis } from '@infrastructure/redis';
import { DEAD_LETTER_QUEUES, WORKER_QUEUES, getChannel } from '@infrastructure/rabbitmq';

export interface QueueHealth {
  queue: string;
  messageCount: number;
  consumerCount: number;
}

export interface PlatformHealthSnapshot {
  uptimeSeconds: number;
  memoryUsageMb: number;
  services: {
    mongo: 'ok' | 'down';
    postgres: 'ok' | 'down';
    redis: 'ok' | 'down';
    rabbitmq: 'ok' | 'down';
  };
  queues: QueueHealth[];
}

/** Redis key holding the time (ms) the last alert evaluation pass finished, on any replica. */
export const ALERT_LAST_PASS_KEY = 'alerts:last-pass';

export type ComponentStatus = 'operational' | 'degraded' | 'down';

export interface StatusComponent {
  id: 'app' | 'ingest' | 'alerts' | 'notifications';
  name: string;
  status: ComponentStatus;
}

/** What the public status page shows: per-component state, no counts or internals. */
export interface PublicStatus {
  status: ComponentStatus;
  updatedAt: string;
  components: StatusComponent[];
}

/** An alert pass runs every minute; three missed passes is "degraded". */
export const ALERT_PASS_STALE_MS = 3 * 60_000;
/** Notifications waiting longer than this are "degraded". */
export const NOTIFICATION_STALE_S = 5 * 60;
/** Unprocessed ingest messages above which data shows up late. */
export const INGEST_BACKLOG_LIMIT = 50_000;

const RANK: Record<ComponentStatus, number> = { operational: 0, degraded: 1, down: 2 };
const worst = (states: ComponentStatus[]): ComponentStatus =>
  states.reduce<ComponentStatus>((a, b) => (RANK[b] > RANK[a] ? b : a), 'operational');

export class PlatformHealthService {
  /** Public, cheap summary for the status page and uptime monitors. */
  async publicStatus(now = Date.now()): Promise<PublicStatus> {
    const snapshot = await this.snapshot();
    const { services, queues } = snapshot;
    const stores: ComponentStatus =
      services.postgres === 'ok' && services.mongo === 'ok' && services.redis === 'ok' ? 'operational' : 'down';

    let ingest: ComponentStatus = 'operational';
    if (services.rabbitmq !== 'ok') ingest = 'down';
    else {
      const work = queues.filter((q) => (WORKER_QUEUES as readonly string[]).includes(q.queue));
      const backlog = work.reduce((sum, q) => sum + q.messageCount, 0);
      if (work.some((q) => q.consumerCount === 0) || backlog > INGEST_BACKLOG_LIMIT) ingest = 'degraded';
    }

    const [alerts, notifications] = await Promise.all([this.alertState(now), this.notificationState()]);
    const components: StatusComponent[] = [
      { id: 'app', name: 'Dashboard and API', status: stores },
      { id: 'ingest', name: 'Data ingestion', status: worst([ingest, stores === 'down' ? 'degraded' : 'operational']) },
      { id: 'alerts', name: 'Alert evaluation', status: alerts },
      { id: 'notifications', name: 'Alert notifications', status: notifications },
    ];
    return { status: worst(components.map((c) => c.status)), updatedAt: new Date(now).toISOString(), components };
  }

  private async alertState(now: number): Promise<ComponentStatus> {
    try {
      const last = Number(await getRedis().get(ALERT_LAST_PASS_KEY));
      return last && now - last <= ALERT_PASS_STALE_MS ? 'operational' : 'degraded';
    } catch {
      return 'down';
    }
  }

  private async notificationState(): Promise<ComponentStatus> {
    try {
      // Oldest notification that is due and still undelivered (rows backing off are not due yet).
      const { rows } = await getPg().query<{ age: string | null }>(
        `SELECT EXTRACT(EPOCH FROM NOW() - MIN(available_at)) AS age FROM outbox
          WHERE delivered_at IS NULL AND failed_at IS NULL AND available_at <= NOW()`,
      );
      return Number(rows[0]?.age ?? 0) > NOTIFICATION_STALE_S ? 'degraded' : 'operational';
    } catch {
      return 'down';
    }
  }

  async snapshot(): Promise<PlatformHealthSnapshot> {
    const [mongo, postgres, redis, rabbitmq, queues] = await Promise.all([
      this.checkMongo(),
      this.checkPostgres(),
      this.checkRedis(),
      this.checkRabbitMq(),
      this.checkQueues(),
    ]);

    return {
      uptimeSeconds: Number(process.uptime().toFixed(0)),
      memoryUsageMb: Number((process.memoryUsage().rss / 1024 / 1024).toFixed(2)),
      services: {
        mongo,
        postgres,
        redis,
        rabbitmq,
      },
      queues,
    };
  }

  private async checkMongo(): Promise<'ok' | 'down'> {
    return mongoose.connection.readyState === 1 ? 'ok' : 'down';
  }

  private async checkPostgres(): Promise<'ok' | 'down'> {
    try {
      const client = await getPg().connect();
      await client.query('SELECT 1');
      client.release();
      return 'ok';
    } catch {
      return 'down';
    }
  }

  private async checkRedis(): Promise<'ok' | 'down'> {
    try {
      await getRedis().ping();
      return 'ok';
    } catch {
      return 'down';
    }
  }

  private async checkRabbitMq(): Promise<'ok' | 'down'> {
    try {
      getChannel();
      return 'ok';
    } catch {
      return 'down';
    }
  }

  private async checkQueues(): Promise<QueueHealth[]> {
    const channel = getChannel();
    // Dead-letter queues are included so a growing backlog of rejected messages is visible.
    const queueNames = [...WORKER_QUEUES, ...DEAD_LETTER_QUEUES];

    const results: QueueHealth[] = [];
    for (const queue of queueNames) {
      try {
        const status = await channel.checkQueue(queue);
        results.push({
          queue,
          messageCount: status.messageCount,
          consumerCount: status.consumerCount,
        });
      } catch {
        results.push({
          queue,
          messageCount: 0,
          consumerCount: 0,
        });
      }
    }

    return results;
  }
}
