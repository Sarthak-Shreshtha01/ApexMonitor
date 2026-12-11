import { Server as HttpServer } from 'http';
import { Server, Socket } from 'socket.io';
import { getRedis } from '@infrastructure/redis';
import { config } from '@config';
import { eventBus } from '@events/event-bus';
import { verifyAccessToken } from '@shared/auth/tokens';
import { UserService } from '@modules/users/user.service';
import { getPg } from '@infrastructure/db/postgres';
import { readLiveSnapshot } from '@shared/live/live-window';

/** How long a project's firing-alert count is reused between broadcasts. */
const ALERT_COUNT_TTL_MS = 10_000;

export class WebSocketService {
  private io: Server;
  private activeRooms: Set<string> = new Set();
  private broadcastInterval: NodeJS.Timeout | null = null;

  private latestInsights: Map<string, any> = new Map();
  private alertCounts = new Map<string, { count: number; at: number }>();
  private usersService = new UserService();

  constructor(server: HttpServer) {
    this.io = new Server(server, {
      cors: {
        origin: config.CORS_ORIGINS,
        methods: ['GET', 'POST'],
        credentials: true,
      },
    });

    this.setupListeners();
    this.startBroadcastLoop();

    eventBus.on('anomaly.detected', (payload) => {
      this.latestInsights.set(payload.projectId, {
        type: payload.type,
        endpoint: payload.endpoint,
        message: payload.meta.message,
        timestamp: Date.now(),
      });
    });

    console.log('✅ [WebSocket] Server initialized');
  }

  private setupListeners() {
    this.io.on('connection', (socket: Socket) => {
      console.log(`🔌 [WebSocket] Client connected: ${socket.id}`);

      // Client requests to join a project room.
      socket.on('join', async (payload: { projectId: string; token?: string }) => {
        try {
          const user = await this.resolveUser(payload.token);
          if (!user) {
            socket.emit('join:error', { message: 'Unauthorized websocket join' });
            return;
          }

          const hasAccess = await this.userCanAccessProject(user.id, payload.projectId);
          if (!hasAccess) {
            socket.emit('join:error', { message: 'No access to this project' });
            return;
          }

          socket.join(payload.projectId);
          this.activeRooms.add(payload.projectId);
          socket.data.userId = user.id;
          socket.data.projectId = payload.projectId;

          socket.emit('join:ok', {
            projectId: payload.projectId,
            userId: user.id,
          });

          console.log(`👥 [WebSocket] Client ${socket.id} joined room: ${payload.projectId}`);
        } catch (error) {
          socket.emit('join:error', { message: 'Join failed' });
        }
      });

      socket.on('disconnect', () => {
        console.log(`🔌 [WebSocket] Client disconnected: ${socket.id}`);
        // We could clean up empty rooms here for optimization
      });
    });
  }

  private async resolveUser(token?: string): Promise<{ id: string; email: string } | null> {
    if (!token) {
      return null;
    }

    try {
      // Only access tokens may join live rooms; refresh/OAuth-state tokens are rejected.
      return verifyAccessToken(token);
    } catch {
      return null;
    }
  }

  private async userCanAccessProject(userId: string, projectId: string): Promise<boolean> {
    const projects = await this.usersService.listProjects(userId);
    return projects.some((project) => project.id === projectId);
  }

  /**
   * Runs every 2 seconds. Iterates over active rooms,
   * pulls live stats from Redis, and broadcasts them. (cite: 731-750)
   */
  /** Rules of the project currently firing (cached for ALERT_COUNT_TTL_MS; 0 if the query fails). */
  private async firingAlertCount(projectId: string): Promise<number> {
    const cached = this.alertCounts.get(projectId);
    if (cached && Date.now() - cached.at < ALERT_COUNT_TTL_MS) return cached.count;
    let count = cached?.count ?? 0;
    try {
      const { rows } = await getPg().query(`SELECT COUNT(*)::int AS n FROM alert_rules WHERE project_id = $1 AND state = 'firing'`, [
        projectId,
      ]);
      count = Number(rows[0]?.n ?? 0);
    } catch {
      // keep the last known count
    }
    this.alertCounts.set(projectId, { count, at: Date.now() });
    return count;
  }

  /** Shutdown: stop the broadcast loop and disconnect every client (they reconnect elsewhere). */
  close(): void {
    if (this.broadcastInterval) clearInterval(this.broadcastInterval);
    this.broadcastInterval = null;
    this.io.disconnectSockets(true);
  }

  private startBroadcastLoop() {
    this.broadcastInterval = setInterval(async () => {
      const redis = getRedis();

      for (const projectId of this.activeRooms) {
        // Check if anyone is actually in the room to save CPU
        const clients = this.io.sockets.adapter.rooms.get(projectId);
        if (!clients || clients.size === 0) {
          this.activeRooms.delete(projectId);
          continue;
        }

        try {
          const [live, activeAlerts] = await Promise.all([readLiveSnapshot(redis, projectId), this.firingAlertCount(projectId)]);
          const insight = this.latestInsights.get(projectId) || null;

          const payload = {
            type: 'pulse:live',
            projectId,
            timestamp: Date.now(),
            data: { ...live, activeAlerts, latestInsight: insight },
          };

          // Push to all clients in this specific project room
          this.io.to(projectId).emit('pulse:live', payload);
        } catch (error) {
          // Skip this tick for the project (Redis hiccup); the next one comes 2 s later.
          console.warn('[WebSocket] live update failed', { projectId, error: (error as Error).message });
        }
      }
    }, 2000);
  }
}
