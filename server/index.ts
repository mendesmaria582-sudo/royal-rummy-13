import { createServer } from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';
import { RoomManager } from './roomManager.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

function getLanIp(): string | null {
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    for (const net of entries || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return null;
}

const PORT = Number(process.env.PORT) || 3002;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || '*';

const app = express();
app.use(cors({ origin: CLIENT_ORIGIN }));
app.use(express.json());

const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: CLIENT_ORIGIN,
    methods: ['GET', 'POST'],
  },
});

const isCloudEnvironment = Boolean(
  process.env.RENDER ||
    process.env.RAILWAY_ENVIRONMENT ||
    process.env.FLY_APP_NAME ||
    process.env.K_SERVICE ||
    process.env.HEROKU_APP_NAME,
);

function detectCloudPublicUrl(): string | null {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.RENDER_EXTERNAL_URL) {
    return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
  }
  if (process.env.RAILWAY_PUBLIC_DOMAIN) {
    return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  }
  if (process.env.FLY_APP_NAME) {
    return `https://${process.env.FLY_APP_NAME}.fly.dev`;
  }
  return null;
}

const roomManager = new RoomManager(io);
let publicUrl: string | null = detectCloudPublicUrl();

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    activeRooms: roomManager.rooms.size,
    uptime: process.uptime(),
  });
});

app.get('/api/network', (req, res) => {
  const forwardedProto = req.headers['x-forwarded-proto'];
  const host = req.headers.host;
  const inferredHttps =
    !publicUrl && forwardedProto === 'https' && host ? `https://${host}` : null;

  res.json({
    lanIp: getLanIp(),
    port: PORT,
    publicUrl: publicUrl || inferredHttps,
  });
});

app.get('/api/rooms/:code', (req, res) => {
  const summary = roomManager.getPublicRoomSummary(req.params.code);
  if (!summary) {
    res.status(404).json({ error: 'Room not found' });
    return;
  }
  res.json(summary);
});

// Serve built production UI if dist/ exists so one server URL works for web + APK
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

function replyAck(ack: unknown, payload: unknown): void {
  if (typeof ack === 'function') {
    ack(payload);
  }
}

io.on('connection', (socket) => {
  socket.on('room:create', (payload: { name?: string; avatar?: string } = {}, ack) => {
    replyAck(
      ack,
      roomManager.createRoom({
        socket,
        name: payload.name,
        avatar: payload.avatar,
      }),
    );
  });

  socket.on(
    'room:join',
    (payload: { roomCode?: string; name?: string; avatar?: string } = {}, ack) => {
      replyAck(
        ack,
        roomManager.joinRoom({
          socket,
          roomCode: payload.roomCode,
          name: payload.name,
          avatar: payload.avatar,
        }),
      );
    },
  );

  socket.on(
    'room:reconnect',
    (payload: { roomCode?: string; playerToken?: string } = {}, ack) => {
      replyAck(
        ack,
        roomManager.reconnect({
          socket,
          roomCode: payload.roomCode,
          playerToken: payload.playerToken,
        }),
      );
    },
  );

  socket.on('room:leave', (_payload, ack) => {
    roomManager.leaveCurrentRoom(socket);
    replyAck(ack, { ok: true });
  });

  socket.on('game:addBot', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.addBot(ctx.player.id));
  });

  socket.on('game:removeBot', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.removeBot(ctx.player.id));
  });

  socket.on('game:start', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.startRound(ctx.player.id));
  });

  socket.on('game:resetMatch', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.resetMatch(ctx.player.id));
  });

  socket.on('game:syncGroups', (payload: { groups?: string[][] } = {}, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.syncGroups(ctx.player.id, payload.groups ?? []));
  });

  socket.on('game:drawClosed', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.drawClosed(ctx.player.id));
  });

  socket.on('game:drawOpen', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.drawOpen(ctx.player.id));
  });

  socket.on('game:discard', (payload: { cardId?: string } = {}, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.discard(ctx.player.id, String(payload.cardId ?? '')));
  });

  socket.on(
    'game:declare',
    (payload: { finishCardId?: string; groups?: string[][] } = {}, ack) => {
      const ctx = roomManager.getPlayerContext(socket);
      if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
      replyAck(
        ack,
        ctx.room.declare(
          ctx.player.id,
          String(payload.finishCardId ?? ''),
          payload.groups,
        ),
      );
    },
  );

  socket.on('game:drop', (_payload, ack) => {
    const ctx = roomManager.getPlayerContext(socket);
    if (!ctx) return replyAck(ack, { error: 'Not in a room.' });
    replyAck(ack, ctx.room.drop(ctx.player.id));
  });

  socket.on('disconnect', () => {
    roomManager.handleDisconnect(socket);
  });
});

let activeTunnel: { stop: () => void } | null = null;
let tunnelFailures = 0;

async function startPublicTunnel(): Promise<void> {
  if (isCloudEnvironment || process.env.ENABLE_TUNNEL === 'false') {
    return;
  }

  let TunnelMod: typeof import('cloudflared');
  try {
    TunnelMod = await import('cloudflared');
  } catch {
    return;
  }

  if (!fs.existsSync(TunnelMod.bin)) {
    return;
  }

  const tunnelTarget = process.env.TUNNEL_TARGET || `http://127.0.0.1:${PORT}`;
  if (activeTunnel) {
    try {
      activeTunnel.stop();
    } catch {
      // ignore
    }
    activeTunnel = null;
  }
  publicUrl = detectCloudPublicUrl();
  tunnelFailures = 0;

  try {
    const cfTunnel = TunnelMod.Tunnel.quick(tunnelTarget);
    activeTunnel = cfTunnel;
    cfTunnel.on('url', (url: string) => {
      if (activeTunnel !== cfTunnel) return;
      if (url.includes('://api.trycloudflare.com')) return;
      publicUrl = url;
      tunnelFailures = 0;
      console.log(`Public HTTPS Invite URL: ${url}`);
    });
    cfTunnel.on('error', (err: Error) => {
      console.warn('Cloudflare tunnel warning:', err?.message || err);
    });
    cfTunnel.on('exit', () => {
      if (activeTunnel === cfTunnel) {
        activeTunnel = null;
        publicUrl = detectCloudPublicUrl();
        setTimeout(() => {
          void startPublicTunnel();
        }, 3000);
      }
    });
  } catch (err) {
    console.warn('Cloudflare tunnel skipped:', err);
  }
}

httpServer.listen(PORT, '0.0.0.0', () => {
  const lanIp = getLanIp();
  console.log(`Royal Rummy multiplayer server listening on http://0.0.0.0:${PORT}`);
  if (publicUrl) {
    console.log(`Cloud Public URL: ${publicUrl}`);
  } else if (lanIp) {
    console.log(`LAN URL: http://${lanIp}:${PORT}`);
  }
  void startPublicTunnel();

  if (!isCloudEnvironment && process.env.ENABLE_TUNNEL !== 'false') {
    setInterval(async () => {
      if (!publicUrl) return;
      try {
        const res = await fetch(`${publicUrl}/api/health`, {
          signal: AbortSignal.timeout(5000),
        });
        if (res.ok) {
          tunnelFailures = 0;
          return;
        }
      } catch {
        // unreachable
      }
      tunnelFailures += 1;
      if (tunnelFailures >= 2) {
        console.warn('Public tunnel unreachable; restarting tunnel...');
        void startPublicTunnel();
      }
    }, 45_000);
  }
});
