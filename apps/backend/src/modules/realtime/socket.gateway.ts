import type { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { trusted, type Types } from 'mongoose';
import { Server, type Namespace as IoNamespace, type Socket } from 'socket.io';
import { z } from 'zod';
import type { AppContext } from '../../context.js';
import { AppError } from '../../errors/AppError.js';
import { checkPointCoordinates } from '../../utils/geo.js';
import { SessionModel } from '../auth/session.model.js';
import { hasPermission } from '../auth/permissions.js';
import { broadcastOfficerLocation } from '../police/officerBroadcast.js';
import { PoliceOfficerModel } from '../police/policeOfficer.model.js';
import { ROLE_ORG, type UserRole } from '../users/user.constants.js';
import { UserModel } from '../users/user.model.js';
import { rooms, type Namespace } from './realtime.hub.js';

/** Socket.IO is served under the API prefix so one proxy rule covers REST and realtime. */
export const SOCKET_PATH = '/api/v1/socket';
/** Sessions of connected sockets are re-checked this often (logout/disable takes effect). */
export const REVALIDATE_MS = 60_000;
/** An officer's device may report a position at most this often. */
export const LOCATION_MIN_INTERVAL_MS = 3_000;

interface SocketUser {
  userId: Types.ObjectId;
  sessionId: Types.ObjectId;
  role: UserRole;
}

const ORG_OF_NAMESPACE: Record<Namespace, 'citizen' | 'government' | 'police'> = {
  citizen: 'citizen',
  government: 'government',
  police: 'police',
};

export const officerLocationSchema = z
  .object({
    longitude: z.number().finite(),
    latitude: z.number().finite(),
    accuracyMeters: z.number().min(0).max(100_000).optional(),
  })
  .strict();

type Ack = (
  response:
    | { ok: true; locationAt: string }
    | { ok: false; code: string; message: string; retryAfterMs?: number },
) => void;

/** The authenticated user, stored on the socket by the namespace middleware. */
const userOf = (socket: Socket): SocketUser => (socket.data as { user: SocketUser }).user;

/** A connection refusal the client can act on (`err.message` + `err.data.code`). */
function refuse(code: string, message: string): Error & { data: { code: string } } {
  return Object.assign(new Error(message), { data: { code } });
}

/**
 * Socket.IO gateway (docs/ARCHITECTURE.md §5).
 *
 * Security:
 *  - the access token travels in the handshake `auth` payload (never the URL, which ends up in
 *    proxy logs) and gets the same checks as an HTTP request: signature/issuer/audience/expiry,
 *    live session, active user, role re-read from the database;
 *  - each namespace admits one organisation only (citizen / government / police);
 *  - rooms are joined by the SERVER from the user's role and station scope; clients cannot
 *    join rooms;
 *  - a socket is disconnected when its access token expires (the client reconnects with a
 *    fresh one), and every {@link REVALIDATE_MS} sessions are re-checked so logout, password
 *    change or a disabled account also ends live connections;
 *  - the only client → server message is an officer's own position: validated, rate-limited,
 *    accepted only while on duty, and broadcast only to their stations' command rooms.
 */
export function createSocketServer(
  httpServer: HttpServer,
  ctx: AppContext,
  options: { revalidateMs?: number } = {},
): Server {
  const io = new Server(httpServer, {
    path: SOCKET_PATH,
    serveClient: false,
    // Inbound messages are a few numbers; refuse anything large.
    maxHttpBufferSize: 4096,
    cors: {
      // Same allow-list as REST. Mobile apps send no Origin header.
      origin: (origin, callback) =>
        callback(null, !origin || ctx.config.http.corsOrigins.includes(origin)),
      credentials: false,
    },
  });

  async function authenticate(socket: Socket, namespace: Namespace): Promise<SocketUser> {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    if (typeof token !== 'string' || token.length === 0 || token.length > 4096) {
      throw refuse('AUTH_REQUIRED', 'Authentication required');
    }
    let claims: { userId: string; sessionId: string };
    try {
      claims = ctx.tokens.verifyAccessToken(token);
    } catch (error) {
      throw refuse(
        error instanceof AppError ? error.code : 'AUTH_TOKEN_INVALID',
        'Invalid access token',
      );
    }
    const [session, user] = await Promise.all([
      SessionModel.findById(claims.sessionId).select('user expiresAt revokedAt').lean(),
      UserModel.findById(claims.userId).select('role status mustChangePassword').lean(),
    ]);
    if (
      !session ||
      String(session.user) !== claims.userId ||
      session.revokedAt ||
      session.expiresAt <= ctx.now() ||
      !user ||
      user.status !== 'active'
    ) {
      throw refuse('AUTH_SESSION_REVOKED', 'Session is no longer valid');
    }
    if (user.mustChangePassword)
      throw refuse('PASSWORD_CHANGE_REQUIRED', 'Change your password first');
    if (ROLE_ORG[user.role] !== ORG_OF_NAMESPACE[namespace]) {
      throw refuse('FORBIDDEN', 'This channel is not available to your account');
    }
    // Disconnect when the token expires; the client reconnects with a refreshed one.
    const decoded = jwt.decode(token) as { exp?: number } | null;
    if (decoded?.exp) {
      const ms = decoded.exp * 1000 - Date.now();
      const timer = setTimeout(
        () => {
          socket.emit('auth:expired');
          socket.disconnect(true);
        },
        Math.max(0, ms),
      );
      timer.unref();
      socket.once('disconnect', () => clearTimeout(timer));
    }
    return { userId: user._id, sessionId: session._id, role: user.role };
  }

  async function joinRooms(socket: Socket, namespace: Namespace, user: SocketUser): Promise<void> {
    await socket.join(rooms.user(String(user.userId)));
    if (namespace === 'citizen') await socket.join(rooms.citizens);
    if (namespace === 'government') await socket.join(rooms.gov);
    if (namespace === 'police' && hasPermission(user.role, 'officer:read_availability')) {
      const profile = await PoliceOfficerModel.findOne({ user: user.userId })
        .select('stationIds')
        .lean();
      for (const station of profile?.stationIds ?? []) {
        await socket.join(rooms.stationCommand(String(station)));
      }
    }
  }

  function handleOfficerLocation(socket: Socket, user: SocketUser): void {
    let lastAccepted = 0;
    socket.on('officer:location', async (payload: unknown, maybeAck?: unknown) => {
      const ack: Ack = typeof maybeAck === 'function' ? (maybeAck as Ack) : () => undefined;
      try {
        // Only officers share positions (dispatchers/admins are not tracked, as over REST).
        if (user.role !== 'police_officer') {
          ack({
            ok: false,
            code: 'FORBIDDEN',
            message: 'Only police officers share their position',
          });
          return;
        }
        const now = Date.now();
        if (now - lastAccepted < LOCATION_MIN_INTERVAL_MS) {
          ack({
            ok: false,
            code: 'RATE_LIMITED',
            message: 'Too many position updates',
            retryAfterMs: LOCATION_MIN_INTERVAL_MS - (now - lastAccepted),
          });
          return;
        }
        const parsed = officerLocationSchema.safeParse(payload);
        const problem = parsed.success
          ? checkPointCoordinates([parsed.data.longitude, parsed.data.latitude])
          : 'expected { longitude, latitude, accuracyMeters? }';
        if (!parsed.success || problem) {
          ack({ ok: false, code: 'VALIDATION_FAILED', message: problem ?? 'invalid position' });
          return;
        }
        lastAccepted = now;
        const at = ctx.now();
        const location = {
          type: 'Point' as const,
          coordinates: [parsed.data.longitude, parsed.data.latitude] as [number, number],
        };
        // Conditional on being on duty, in one write: going off duty (which erases the
        // position) can never be overtaken by a late position update.
        const profile = await PoliceOfficerModel.findOneAndUpdate(
          { user: user.userId, dutyStatus: 'on_duty' },
          { $set: { lastLocation: location, lastLocationAt: at } },
          { returnDocument: 'after' },
        )
          .select('stationIds')
          .lean();
        if (!profile) {
          ack({
            ok: false,
            code: 'NOT_ON_DUTY',
            message: 'Go on duty before sharing your position',
          });
          return;
        }
        broadcastOfficerLocation(ctx.realtime, profile.stationIds, {
          officerId: String(user.userId),
          location,
          ...(parsed.data.accuracyMeters !== undefined
            ? { accuracyMeters: parsed.data.accuracyMeters }
            : {}),
          locationAt: at.toISOString(),
        });
        ack({ ok: true, locationAt: at.toISOString() });
      } catch (error) {
        ctx.logger.error({ err: error }, 'officer location update failed');
        ack({ ok: false, code: 'INTERNAL', message: 'Could not store the position' });
      }
    });
  }

  const namespaces = new Map<Namespace, IoNamespace>();
  for (const namespace of ['citizen', 'government', 'police'] as const) {
    const nsp = io.of(`/${namespace}`);
    namespaces.set(namespace, nsp);
    nsp.use((socket, next) => {
      authenticate(socket, namespace)
        .then((user) => {
          (socket.data as { user?: SocketUser }).user = user;
          next();
        })
        .catch((error: unknown) =>
          next(error instanceof Error ? error : refuse('AUTH_REQUIRED', 'Authentication required')),
        );
    });
    nsp.on('connection', (socket) => {
      const user = userOf(socket);
      // Nothing is processed until the rooms are joined.
      joinRooms(socket, namespace, user)
        .then(() => {
          if (namespace === 'police') handleOfficerLocation(socket, user);
          socket.emit('ready', { namespace });
        })
        .catch((error: unknown) => {
          ctx.logger.error({ err: error }, 'socket room join failed');
          socket.disconnect(true);
        });
    });
  }

  // Ends live connections whose session was revoked or whose account was disabled.
  const revalidate = setInterval(() => {
    void (async () => {
      const sockets = [...namespaces.values()].flatMap((nsp) => [...nsp.sockets.values()]);
      if (sockets.length === 0) return;
      const sessionIds = [...new Set(sockets.map((s) => String(userOf(s).sessionId)))];
      const [sessions, users] = await Promise.all([
        SessionModel.find({ _id: trusted({ $in: sessionIds }) })
          .select('expiresAt revokedAt')
          .lean(),
        UserModel.find({
          _id: trusted({ $in: [...new Set(sockets.map((s) => String(userOf(s).userId)))] }),
        })
          .select('role status')
          .lean(),
      ]);
      const now = ctx.now();
      for (const socket of sockets) {
        const u = userOf(socket);
        const session = sessions.find((s) => String(s._id) === String(u.sessionId));
        const account = users.find((x) => String(x._id) === String(u.userId));
        if (
          !session ||
          session.revokedAt ||
          session.expiresAt <= now ||
          !account ||
          account.status !== 'active' ||
          account.role !== u.role
        ) {
          socket.emit('auth:revoked');
          socket.disconnect(true);
        }
      }
    })().catch((error: unknown) => ctx.logger.error({ err: error }, 'socket revalidation failed'));
  }, options.revalidateMs ?? REVALIDATE_MS);
  revalidate.unref();
  httpServer.once('close', () => clearInterval(revalidate));

  ctx.realtime.attach(io);
  return io;
}
