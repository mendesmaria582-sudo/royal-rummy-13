import { randomInt } from 'node:crypto';
import type { Server, Socket } from 'socket.io';
import { RummyRoom, type RoomPlayer } from './room.ts';

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RECONNECT_GRACE_MS = 45_000;

export class RoomManager {
  readonly rooms = new Map<string, RummyRoom>();
  private readonly socketToPlayer = new Map<
    string,
    { roomCode: string; playerId: string }
  >();
  private readonly disconnectTimers = new Map<
    string,
    ReturnType<typeof setTimeout>
  >();
  private readonly io: Server | null;

  constructor(io: Server | null = null) {
    this.io = io;
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 25; attempt++) {
      let code = '';
      for (let i = 0; i < 6; i++) {
        code += ROOM_CODE_CHARS[randomInt(0, ROOM_CODE_CHARS.length)];
      }
      if (!this.rooms.has(code)) {
        return code;
      }
    }
    throw new Error('Failed to generate unique room code.');
  }

  createRoom(params: {
    socket: Socket;
    name?: string;
    avatar?: string;
  }): {
    ok?: boolean;
    roomCode?: string;
    playerId?: string;
    playerToken?: string;
    state?: ReturnType<RummyRoom['getStateForViewer']>;
    error?: string;
  } {
    this.leaveCurrentRoom(params.socket);

    const roomCode = this.generateRoomCode();
    const room = new RummyRoom(roomCode, this.io);
    const joined = room.addHumanPlayer({
      socketId: params.socket.id,
      name: params.name || 'Host',
      avatar: params.avatar || '👑',
      isHost: true,
    });

    if (joined.error || !joined.player) {
      return { error: joined.error ?? 'Unable to create room.' };
    }

    this.rooms.set(roomCode, room);
    this.socketToPlayer.set(params.socket.id, {
      roomCode,
      playerId: joined.player.id,
    });
    params.socket.join(roomCode);

    return {
      ok: true,
      roomCode,
      playerId: joined.player.id,
      playerToken: joined.player.token,
      state: room.getStateForViewer(joined.player.id),
    };
  }

  joinRoom(params: {
    socket: Socket;
    roomCode?: string;
    name?: string;
    avatar?: string;
  }): {
    ok?: boolean;
    roomCode?: string;
    playerId?: string;
    playerToken?: string;
    state?: ReturnType<RummyRoom['getStateForViewer']>;
    error?: string;
  } {
    const cleanCode = String(params.roomCode || '')
      .trim()
      .toUpperCase();
    const room = this.rooms.get(cleanCode);
    if (!room) {
      return { error: `Room "${cleanCode}" not found.` };
    }

    this.leaveCurrentRoom(params.socket);

    const joined = room.addHumanPlayer({
      socketId: params.socket.id,
      name: params.name || 'Player',
      avatar: params.avatar || '🃏',
      isHost: false,
    });

    if (joined.error || !joined.player) {
      return { error: joined.error ?? 'Unable to join room.' };
    }

    this.socketToPlayer.set(params.socket.id, {
      roomCode: cleanCode,
      playerId: joined.player.id,
    });
    params.socket.join(cleanCode);

    return {
      ok: true,
      roomCode: cleanCode,
      playerId: joined.player.id,
      playerToken: joined.player.token,
      state: room.getStateForViewer(joined.player.id),
    };
  }

  reconnect(params: {
    socket: Socket;
    roomCode?: string;
    playerToken?: string;
  }): {
    ok?: boolean;
    roomCode?: string;
    playerId?: string;
    playerToken?: string;
    state?: ReturnType<RummyRoom['getStateForViewer']>;
    error?: string;
  } {
    const cleanCode = String(params.roomCode || '')
      .trim()
      .toUpperCase();
    const room = this.rooms.get(cleanCode);
    if (!room) {
      return { error: 'Room expired or no longer exists.' };
    }

    const player = room.players.find(
      (p) => !p.isBot && p.token === params.playerToken,
    );
    if (!player) {
      return { error: 'Session expired. Please rejoin the room.' };
    }

    const pendingTimer = this.disconnectTimers.get(player.id);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.disconnectTimers.delete(player.id);
    }

    if (player.socketId && player.socketId !== params.socket.id) {
      this.socketToPlayer.delete(player.socketId);
    }

    player.socketId = params.socket.id;
    player.connected = true;
    player.disconnectedAt = null;

    this.socketToPlayer.set(params.socket.id, {
      roomCode: cleanCode,
      playerId: player.id,
    });
    params.socket.join(cleanCode);
    room.broadcastState();

    return {
      ok: true,
      roomCode: cleanCode,
      playerId: player.id,
      playerToken: player.token,
      state: room.getStateForViewer(player.id),
    };
  }

  getPlayerContext(socket: Socket): { room: RummyRoom; player: RoomPlayer } | null {
    const ref = this.socketToPlayer.get(socket.id);
    if (!ref) return null;
    const room = this.rooms.get(ref.roomCode);
    if (!room) return null;
    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return null;
    return { room, player };
  }

  leaveCurrentRoom(socket: Socket): void {
    const ref = this.socketToPlayer.get(socket.id);
    if (!ref) return;

    this.socketToPlayer.delete(socket.id);
    socket.leave(ref.roomCode);

    const pendingTimer = this.disconnectTimers.get(ref.playerId);
    if (pendingTimer) {
      clearTimeout(pendingTimer);
      this.disconnectTimers.delete(ref.playerId);
    }

    const room = this.rooms.get(ref.roomCode);
    if (!room) return;

    room.removePlayer(ref.playerId);
    this.cleanupIfNoHumans(ref.roomCode);
  }

  handleDisconnect(socket: Socket): void {
    const ref = this.socketToPlayer.get(socket.id);
    if (!ref) return;

    this.socketToPlayer.delete(socket.id);
    const room = this.rooms.get(ref.roomCode);
    if (!room) return;

    const player = room.players.find((p) => p.id === ref.playerId);
    if (!player) return;

    player.connected = false;
    player.disconnectedAt = Date.now();
    room.broadcastState();

    const timer = setTimeout(() => {
      this.disconnectTimers.delete(ref.playerId);
      const activeRoom = this.rooms.get(ref.roomCode);
      if (!activeRoom) return;

      const target = activeRoom.players.find((p) => p.id === ref.playerId);
      if (target && !target.connected) {
        activeRoom.removePlayer(ref.playerId);
        this.cleanupIfNoHumans(ref.roomCode);
      }
    }, RECONNECT_GRACE_MS);

    this.disconnectTimers.set(ref.playerId, timer);
  }

  getPublicRoomSummary(roomCode: string) {
    const cleanCode = roomCode.trim().toUpperCase();
    const room = this.rooms.get(cleanCode);
    if (!room) return null;
    return {
      roomCode: room.roomCode,
      phase: room.phase,
      playerCount: room.players.length,
      maxPlayers: 6,
    };
  }

  private cleanupIfNoHumans(roomCode: string): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;
    const hasHumans = room.players.some((p) => !p.isBot);
    if (!hasHumans) {
      room.destroy();
      this.rooms.delete(roomCode);
    }
  }
}
