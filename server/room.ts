import { randomInt, randomUUID } from 'node:crypto';
import type { Server } from 'socket.io';
import {
  decideBotDiscardOrDeclare,
  decideBotDraw,
  optimizeHandGroups,
} from '../bot.ts';
import {
  dealGame,
  discardToOpenPile,
  drawFromClosedPile,
  drawFromOpenPile,
  isPrintedJoker,
} from '../deck.ts';
import {
  calculateDropPenalty,
  calculateHandPenalty,
  calculateInvalidDeclarationPenalty,
} from '../scorer.ts';
import {
  HAND_SIZE,
  SUITS,
  type Card,
  type Rank,
} from '../types.ts';
import { validateHand } from '../validator.ts';

export type RoomPhase = 'waiting' | 'playing' | 'round_over';
export type TurnSubPhase = 'draw' | 'discard';
export type PlayerRoundStatus =
  | 'waiting'
  | 'active'
  | 'dropped'
  | 'wrong_show'
  | 'winner';

export interface RoomPlayer {
  id: string;
  token: string;
  socketId: string | null;
  name: string;
  avatar: string;
  isBot: boolean;
  isHost: boolean;
  connected: boolean;
  disconnectedAt: number | null;
  seatIndex: number;
  hand: Card[];
  groups: Card[][];
  status: PlayerRoundStatus;
  drawsCount: number;
  justDrewFromOpenId: string | null;
  lastDrawnCardId: string | null;
  roundPoints: number;
  totalSessionPoints: number;
}

export interface RevealedPlayerResult {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  status: PlayerRoundStatus;
  groups: Card[][];
  roundPoints: number;
  totalSessionPoints: number;
  isWinner: boolean;
}

export interface MultiplayerRoundSummary {
  title: string;
  subtitle: string;
  wildJokerRank: Rank;
  players: RevealedPlayerResult[];
}

export interface PublicPlayerView {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  isHost: boolean;
  connected: boolean;
  seatIndex: number;
  status: PlayerRoundStatus;
  cardCount: number;
  drawsCount: number;
  roundPoints: number;
  totalSessionPoints: number;
}

export interface ClientRoomState {
  roomCode: string;
  phase: RoomPhase;
  turnSubPhase: TurnSubPhase;
  roundNumber: number;
  turnDeadline: number | null;
  currentTurnPlayerId: string | null;
  wildJokerCard: Card | null;
  wildJokerRank: Rank | null;
  closedPileCount: number;
  openPileCount: number;
  topOpenCard: Card | null;
  statusMessage: string;
  selfId: string;
  selfGroups: Card[][];
  selfJustDrewFromOpenId: string | null;
  selfLastDrawnCardId: string | null;
  players: PublicPlayerView[];
  roundSummary: MultiplayerRoundSummary | null;
}

const MAX_PLAYERS = 6;
const TURN_TIMEOUT_MS = 45_000;
const BOT_DRAW_DELAY_MS = 220;
const BOT_DISCARD_DELAY_MS = 250;

const RANK_ORDER: Record<Rank, number> = {
  A: 1,
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  '10': 10,
  J: 11,
  Q: 12,
  K: 13,
};

function cryptoRng(): number {
  return randomInt(0, 1_000_000_000) / 1_000_000_000;
}

function sortCardsIntoSuitGroups(cards: readonly Card[]): Card[][] {
  const groups: Card[][] = [];
  for (const suit of SUITS) {
    const suited = cards
      .filter((c) => !isPrintedJoker(c) && c.suit === suit)
      .sort((a, b) => RANK_ORDER[a.rank as Rank] - RANK_ORDER[b.rank as Rank]);
    if (suited.length > 0) {
      groups.push(suited);
    }
  }
  const jokers = cards.filter((c) => isPrintedJoker(c));
  if (jokers.length > 0) {
    groups.push(jokers);
  }
  return groups;
}

function formatCardText(card: Card): string {
  if (isPrintedJoker(card)) return 'Printed Joker';
  const suitSymbol =
    card.suit === 'spades'
      ? '♠'
      : card.suit === 'hearts'
        ? '♥'
        : card.suit === 'diamonds'
          ? '♦'
          : '♣';
  return `${card.rank}${suitSymbol}`;
}

const BOT_NAMES = ['Aarav Bot', 'Meera Bot', 'Vikram Bot', 'Diya Bot', 'Kabir Bot'];
const BOT_AVATARS = ['🤖', '🦊', '🦁', '🐼', '🐯'];

export class RummyRoom {
  readonly roomCode: string;
  private readonly io: Server | null;
  phase: RoomPhase = 'waiting';
  turnSubPhase: TurnSubPhase = 'draw';
  roundNumber = 0;
  dealerIndex = -1;
  currentTurnIndex = 0;
  turnDeadline: number | null = null;
  players: RoomPlayer[] = [];
  closedPile: Card[] = [];
  openPile: Card[] = [];
  wildJokerCard: Card | null = null;
  wildJokerRank: Rank | null = null;
  statusMessage = 'Waiting for players to join…';
  roundSummary: MultiplayerRoundSummary | null = null;

  private turnTimer: ReturnType<typeof setTimeout> | null = null;
  private botTimers: ReturnType<typeof setTimeout>[] = [];

  constructor(roomCode: string, io: Server | null = null) {
    this.roomCode = roomCode;
    this.io = io;
  }

  private clearTimers(): void {
    if (this.turnTimer) {
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    for (const t of this.botTimers) {
      clearTimeout(t);
    }
    this.botTimers = [];
  }

  destroy(): void {
    this.clearTimers();
  }

  addHumanPlayer(params: {
    socketId: string;
    name: string;
    avatar: string;
    isHost: boolean;
  }): { player?: RoomPlayer; error?: string } {
    if (this.players.length >= MAX_PLAYERS) {
      return { error: 'Room is full (maximum 6 players).' };
    }
    if (this.phase === 'playing') {
      return { error: 'A round is already in progress. Wait for the next round.' };
    }

    const cleanName = params.name.trim().slice(0, 18) || `Player ${this.players.length + 1}`;
    const player: RoomPlayer = {
      id: randomUUID(),
      token: randomUUID(),
      socketId: params.socketId,
      name: cleanName,
      avatar: params.avatar || '🃏',
      isBot: false,
      isHost: params.isHost,
      connected: true,
      disconnectedAt: null,
      seatIndex: this.players.length,
      hand: [],
      groups: [],
      status: 'waiting',
      drawsCount: 0,
      justDrewFromOpenId: null,
      lastDrawnCardId: null,
      roundPoints: 0,
      totalSessionPoints: 0,
    };

    this.players.push(player);
    this.statusMessage = `${player.name} joined the table.`;
    this.broadcastState();
    return { player };
  }

  addBot(requesterId: string): { ok?: boolean; error?: string } {
    const requester = this.players.find((p) => p.id === requesterId);
    if (!requester?.isHost) {
      return { error: 'Only the host can add bots.' };
    }
    if (this.phase === 'playing') {
      return { error: 'Cannot add bots mid-round.' };
    }
    if (this.players.length >= MAX_PLAYERS) {
      return { error: 'Table is already full (6 players max).' };
    }

    const botIndex = this.players.filter((p) => p.isBot).length;
    const bot: RoomPlayer = {
      id: `bot-${randomUUID().slice(0, 8)}`,
      token: randomUUID(),
      socketId: null,
      name: BOT_NAMES[botIndex % BOT_NAMES.length],
      avatar: BOT_AVATARS[botIndex % BOT_AVATARS.length],
      isBot: true,
      isHost: false,
      connected: true,
      disconnectedAt: null,
      seatIndex: this.players.length,
      hand: [],
      groups: [],
      status: 'waiting',
      drawsCount: 0,
      justDrewFromOpenId: null,
      lastDrawnCardId: null,
      roundPoints: 0,
      totalSessionPoints: 0,
    };

    this.players.push(bot);
    this.statusMessage = `${bot.name} took a seat at the table.`;
    this.broadcastState();
    return { ok: true };
  }

  removeBot(requesterId: string): { ok?: boolean; error?: string } {
    const requester = this.players.find((p) => p.id === requesterId);
    if (!requester?.isHost) {
      return { error: 'Only the host can remove bots.' };
    }
    if (this.phase === 'playing') {
      return { error: 'Cannot remove bots mid-round.' };
    }

    const lastBotIdx = [...this.players]
      .reverse()
      .findIndex((p) => p.isBot);
    if (lastBotIdx === -1) {
      return { error: 'No bots seated.' };
    }

    const actualIdx = this.players.length - 1 - lastBotIdx;
    const [removed] = this.players.splice(actualIdx, 1);
    this.reindexSeats();
    this.statusMessage = `${removed.name} left the table.`;
    this.broadcastState();
    return { ok: true };
  }

  removePlayer(playerId: string): void {
    const idx = this.players.findIndex((p) => p.id === playerId);
    if (idx === -1) return;

    const [removed] = this.players.splice(idx, 1);
    if (removed.isHost && this.players.length > 0) {
      const nextHuman = this.players.find((p) => !p.isBot) ?? this.players[0];
      if (nextHuman) {
        nextHuman.isHost = true;
      }
    }
    this.reindexSeats();

    if (this.phase === 'playing') {
      if (removed.status === 'active') {
        const active = this.getActivePlayers();
        if (active.length <= 1) {
          this.finishRoundByLastSurvivor(active[0] ?? null, `${removed.name} left the table.`);
          return;
        }
        if (idx <= this.currentTurnIndex) {
          this.currentTurnIndex = Math.max(0, this.currentTurnIndex - 1);
        }
        this.advanceToNextActiveTurn();
        return;
      }
    }

    this.statusMessage = `${removed.name} left the table.`;
    this.broadcastState();
  }

  private reindexSeats(): void {
    this.players.forEach((p, idx) => {
      p.seatIndex = idx;
    });
  }

  startRound(requesterId: string): { ok?: boolean; error?: string } {
    const requester = this.players.find((p) => p.id === requesterId);
    if (!requester?.isHost) {
      return { error: 'Only the host can start the round.' };
    }
    if (this.players.length < 2 || this.players.length > MAX_PLAYERS) {
      return { error: 'Need 2 to 6 players to deal.' };
    }
    if (this.phase === 'playing') {
      return { error: 'Round already in progress.' };
    }

    this.clearTimers();
    this.roundNumber += 1;
    this.dealerIndex = (this.dealerIndex + 1) % this.players.length;
    this.roundSummary = null;

    const dealt = dealGame(this.players.length, cryptoRng);
    this.closedPile = dealt.closedPile;
    this.openPile = dealt.openPile;
    this.wildJokerCard = dealt.wildJokerCard;
    this.wildJokerRank = dealt.wildJokerRank;

    this.players.forEach((p, idx) => {
      p.hand = [...dealt.hands[idx]];
      p.groups = sortCardsIntoSuitGroups(p.hand);
      p.status = 'active';
      p.drawsCount = 0;
      p.justDrewFromOpenId = null;
      p.lastDrawnCardId = null;
      p.roundPoints = 0;
    });

    this.phase = 'playing';
    this.turnSubPhase = 'draw';
    this.currentTurnIndex = (this.dealerIndex + 1) % this.players.length;

    const starter = this.players[this.currentTurnIndex];
    this.statusMessage = `Round ${this.roundNumber} dealt! Wild Joker is ${this.wildJokerRank}. ${starter.name}'s turn to draw.`;

    this.scheduleCurrentTurn();
    this.broadcastState();
    return { ok: true };
  }

  resetMatch(requesterId: string): { ok?: boolean; error?: string } {
    const requester = this.players.find((p) => p.id === requesterId);
    if (!requester?.isHost) {
      return { error: 'Only the host can reset the match.' };
    }
    this.clearTimers();
    this.roundNumber = 0;
    this.dealerIndex = -1;
    this.phase = 'waiting';
    this.roundSummary = null;
    this.closedPile = [];
    this.openPile = [];
    this.wildJokerCard = null;
    this.wildJokerRank = null;
    this.turnDeadline = null;
    this.players.forEach((p) => {
      p.hand = [];
      p.groups = [];
      p.status = 'waiting';
      p.roundPoints = 0;
      p.totalSessionPoints = 0;
      p.drawsCount = 0;
      p.justDrewFromOpenId = null;
      p.lastDrawnCardId = null;
    });
    this.statusMessage = 'Match reset. Ready to deal!';
    this.broadcastState();
    return { ok: true };
  }

  syncGroups(playerId: string, groupCardIds: string[][]): { ok?: boolean; error?: string } {
    const player = this.players.find((p) => p.id === playerId);
    if (!player) return { error: 'Player not found.' };
    if (this.phase !== 'playing') return { error: 'No active round.' };

    const flatIds = groupCardIds.flat();
    if (flatIds.length !== player.hand.length) {
      return { error: 'Group card count does not match your hand.' };
    }

    const byId = new Map(player.hand.map((c) => [c.id, c]));
    const seen = new Set<string>();
    const newGroups: Card[][] = [];

    for (const gIds of groupCardIds) {
      if (!Array.isArray(gIds) || gIds.length === 0) continue;
      const mapped: Card[] = [];
      for (const id of gIds) {
        const card = byId.get(id);
        if (!card || seen.has(id)) {
          return { error: 'Invalid card ID in groups.' };
        }
        seen.add(id);
        mapped.push(card);
      }
      newGroups.push(mapped);
    }

    if (seen.size !== player.hand.length) {
      return { error: 'Groups must contain every card in your hand.' };
    }

    player.groups = newGroups;
    return { ok: true };
  }

  drawClosed(playerId: string): { ok?: boolean; error?: string } {
    const check = this.validateTurnAction(playerId, 'draw');
    if (check.error || !check.player) return { error: check.error };
    const player = check.player;

    const { card, state } = drawFromClosedPile(
      { closedPile: this.closedPile, openPile: this.openPile },
      cryptoRng,
    );
    this.closedPile = state.closedPile;
    this.openPile = state.openPile;

    player.hand.push(card);
    player.groups.push([card]);
    player.drawsCount += 1;
    player.justDrewFromOpenId = null;
    player.lastDrawnCardId = card.id;

    this.turnSubPhase = 'discard';
    this.statusMessage = `${player.name} drew from Closed Deck.`;
    this.broadcastState();
    return { ok: true };
  }

  drawOpen(playerId: string): { ok?: boolean; error?: string } {
    const check = this.validateTurnAction(playerId, 'draw');
    if (check.error || !check.player) return { error: check.error };
    const player = check.player;

    if (this.openPile.length === 0) {
      return { error: 'Open Pile is empty.' };
    }

    const { card, state } = drawFromOpenPile({
      closedPile: this.closedPile,
      openPile: this.openPile,
    });
    this.closedPile = state.closedPile;
    this.openPile = state.openPile;

    player.hand.push(card);
    player.groups.push([card]);
    player.drawsCount += 1;
    player.justDrewFromOpenId = card.id;
    player.lastDrawnCardId = card.id;

    this.turnSubPhase = 'discard';
    this.statusMessage = `${player.name} picked ${formatCardText(card)} from Open Pile.`;
    this.broadcastState();
    return { ok: true };
  }

  discard(playerId: string, cardId: string): { ok?: boolean; error?: string } {
    const check = this.validateTurnAction(playerId, 'discard');
    if (check.error || !check.player) return { error: check.error };
    const player = check.player;

    if (player.justDrewFromOpenId === cardId) {
      return { error: 'You cannot discard the exact card you just picked from the Open Pile.' };
    }

    const cardIdx = player.hand.findIndex((c) => c.id === cardId);
    if (cardIdx === -1) {
      return { error: 'Card not found in your hand.' };
    }

    const [discarded] = player.hand.splice(cardIdx, 1);
    player.groups = player.groups
      .map((g) => g.filter((c) => c.id !== cardId))
      .filter((g) => g.length > 0);
    player.justDrewFromOpenId = null;
    player.lastDrawnCardId = null;

    const nextPiles = discardToOpenPile(
      { closedPile: this.closedPile, openPile: this.openPile },
      discarded,
    );
    this.closedPile = nextPiles.closedPile;
    this.openPile = nextPiles.openPile;

    this.statusMessage = `${player.name} discarded ${formatCardText(discarded)}.`;
    this.advanceToNextActiveTurn();
    return { ok: true };
  }

  declare(
    playerId: string,
    finishCardId: string,
    submittedGroupIds?: string[][],
  ): { ok?: boolean; valid?: boolean; error?: string } {
    const check = this.validateTurnAction(playerId, 'discard');
    if (check.error || !check.player) return { error: check.error };
    const player = check.player;

    if (player.hand.length !== HAND_SIZE + 1) {
      return { error: 'You must hold 14 cards to declare.' };
    }

    const finishIdx = player.hand.findIndex((c) => c.id === finishCardId);
    if (finishIdx === -1) {
      return { error: 'Finish card not found in your hand.' };
    }

    const [finishCard] = player.hand.splice(finishIdx, 1);
    const nextPiles = discardToOpenPile(
      { closedPile: this.closedPile, openPile: this.openPile },
      finishCard,
    );
    this.closedPile = nextPiles.closedPile;
    this.openPile = nextPiles.openPile;
    player.justDrewFromOpenId = null;
    player.lastDrawnCardId = null;

    // Resolve the 13-card groups from submittedGroupIds or existing player.groups
    let remainingGroups: Card[][];
    if (submittedGroupIds) {
      const byId = new Map(player.hand.map((c) => [c.id, c]));
      const seen = new Set<string>();
      const built: Card[][] = [];
      for (const gIds of submittedGroupIds) {
        const mapped: Card[] = [];
        for (const id of gIds) {
          const card = byId.get(id);
          if (!card || seen.has(id)) {
            return { error: 'Invalid card grouping submitted for declaration.' };
          }
          seen.add(id);
          mapped.push(card);
        }
        if (mapped.length > 0) built.push(mapped);
      }
      if (seen.size !== HAND_SIZE) {
        return { error: 'Declaration groups must cover all 13 remaining cards.' };
      }
      remainingGroups = built;
    } else {
      remainingGroups = player.groups
        .map((g) => g.filter((c) => c.id !== finishCardId))
        .filter((g) => g.length > 0);
    }

    player.groups = remainingGroups;
    const validation = validateHand(remainingGroups, this.wildJokerRank);

    if (validation.isValid) {
      this.clearTimers();
      player.status = 'winner';
      player.roundPoints = 0;

      for (const other of this.players) {
        if (other.id === player.id) continue;
        if (other.status === 'active') {
          const groupsToScore = other.isBot
            ? optimizeHandGroups(other.hand, this.wildJokerRank).groups
            : other.groups;
          other.groups = groupsToScore;
          const penalty = calculateHandPenalty(groupsToScore, this.wildJokerRank);
          other.roundPoints = penalty.totalPoints;
          other.totalSessionPoints += penalty.totalPoints;
        }
      }

      this.finalizeRound(
        `${player.name} Wins the Round!`,
        `${player.name} discarded ${formatCardText(finishCard)} and made a valid 13-card declaration.`,
      );
      return { ok: true, valid: true };
    }

    // Wrong Show (-80 pts)
    const wrongPts = calculateInvalidDeclarationPenalty();
    player.status = 'wrong_show';
    player.roundPoints = wrongPts;
    player.totalSessionPoints += wrongPts;

    const remainingActive = this.getActivePlayers();
    if (remainingActive.length <= 1) {
      this.finishRoundByLastSurvivor(
        remainingActive[0] ?? null,
        `${player.name} made an invalid declaration (-${wrongPts} pts).`,
      );
    } else {
      this.statusMessage = `${player.name} made a Wrong Show (-${wrongPts} pts)! Game continues.`;
      this.advanceToNextActiveTurn();
    }

    return { ok: true, valid: false };
  }

  drop(playerId: string): { ok?: boolean; error?: string } {
    const check = this.validateTurnAction(playerId, 'draw');
    if (check.error || !check.player) return { error: check.error };
    const player = check.player;

    const dropType = player.drawsCount === 0 ? 'first' : 'middle';
    const dropPts = calculateDropPenalty(dropType);

    player.status = 'dropped';
    player.roundPoints = dropPts;
    player.totalSessionPoints += dropPts;

    const remainingActive = this.getActivePlayers();
    if (remainingActive.length <= 1) {
      this.finishRoundByLastSurvivor(
        remainingActive[0] ?? null,
        `${player.name} took a ${dropType === 'first' ? 'First' : 'Middle'} Drop (-${dropPts} pts).`,
      );
    } else {
      this.statusMessage = `${player.name} dropped (-${dropPts} pts).`;
      this.advanceToNextActiveTurn();
    }

    return { ok: true };
  }

  private validateTurnAction(
    playerId: string,
    requiredSubPhase: TurnSubPhase,
  ): { player?: RoomPlayer; error?: string } {
    if (this.phase !== 'playing') {
      return { error: 'No round is currently playing.' };
    }
    const current = this.players[this.currentTurnIndex];
    if (!current || current.id !== playerId) {
      return { error: 'It is not your turn.' };
    }
    if (current.status !== 'active') {
      return { error: 'You are no longer active in this round.' };
    }
    if (this.turnSubPhase !== requiredSubPhase) {
      return {
        error:
          requiredSubPhase === 'draw'
            ? 'You have already drawn — discard a card or declare.'
            : 'Draw a card from the Closed Deck or Open Pile first.',
      };
    }
    return { player: current };
  }

  private getActivePlayers(): RoomPlayer[] {
    return this.players.filter((p) => p.status === 'active');
  }

  private finishRoundByLastSurvivor(
    survivor: RoomPlayer | null,
    reasonText: string,
  ): void {
    this.clearTimers();
    if (survivor) {
      survivor.status = 'winner';
      survivor.roundPoints = 0;
    }

    for (const p of this.players) {
      if (p.isBot && p.hand.length === HAND_SIZE) {
        p.groups = optimizeHandGroups(p.hand, this.wildJokerRank).groups;
      }
    }

    this.finalizeRound(
      survivor ? `${survivor.name} Wins the Round!` : 'Round Over',
      reasonText,
    );
  }

  private finalizeRound(title: string, subtitle: string): void {
    this.phase = 'round_over';
    this.turnDeadline = null;
    this.statusMessage = `${title} ${subtitle}`;

    this.roundSummary = {
      title,
      subtitle,
      wildJokerRank: this.wildJokerRank ?? 'A',
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: p.isBot,
        status: p.status,
        groups: p.groups.length > 0 ? p.groups : [p.hand],
        roundPoints: p.roundPoints,
        totalSessionPoints: p.totalSessionPoints,
        isWinner: p.status === 'winner',
      })),
    };

    this.broadcastState();
  }

  private advanceToNextActiveTurn(): void {
    const total = this.players.length;
    for (let offset = 1; offset <= total; offset++) {
      const idx = (this.currentTurnIndex + offset) % total;
      if (this.players[idx].status === 'active') {
        this.currentTurnIndex = idx;
        this.turnSubPhase = 'draw';
        this.scheduleCurrentTurn();
        this.broadcastState();
        return;
      }
    }
  }

  private scheduleCurrentTurn(): void {
    this.clearTimers();
    if (this.phase !== 'playing') return;

    const current = this.players[this.currentTurnIndex];
    if (!current || current.status !== 'active') return;

    if (current.isBot) {
      this.turnDeadline = null;
      this.scheduleBotTurn(current);
      return;
    }

    this.turnDeadline = Date.now() + TURN_TIMEOUT_MS;
    this.turnTimer = setTimeout(() => {
      this.handleHumanTimeout(current.id);
    }, TURN_TIMEOUT_MS);
  }

  private handleHumanTimeout(playerId: string): void {
    if (this.phase !== 'playing') return;
    const current = this.players[this.currentTurnIndex];
    if (!current || current.id !== playerId || current.status !== 'active') return;

    if (this.turnSubPhase === 'draw') {
      this.drawClosed(playerId);
    }

    // Discard last drawn card or a safe non-open-picked card
    const updated = this.players.find((p) => p.id === playerId);
    if (!updated || updated.hand.length !== HAND_SIZE + 1) return;

    const candidate =
      updated.hand.find((c) => c.id === updated.lastDrawnCardId && c.id !== updated.justDrewFromOpenId) ??
      updated.hand.find((c) => c.id !== updated.justDrewFromOpenId) ??
      updated.hand[updated.hand.length - 1];

    if (candidate) {
      this.discard(playerId, candidate.id);
    }
  }

  private scheduleBotTurn(bot: RoomPlayer): void {
    const t1 = setTimeout(() => {
      if (this.phase !== 'playing') return;
      const current = this.players[this.currentTurnIndex];
      if (!current || current.id !== bot.id || current.status !== 'active') return;

      const topOpen = this.openPile[this.openPile.length - 1];
      const drawChoice = decideBotDraw(bot.hand, topOpen, this.wildJokerRank);

      if (drawChoice === 'open' && this.openPile.length > 0) {
        this.drawOpen(bot.id);
      } else {
        this.drawClosed(bot.id);
      }

      const t2 = setTimeout(() => {
        if (this.phase !== 'playing') return;
        const afterDraw = this.players.find((p) => p.id === bot.id);
        if (!afterDraw || afterDraw.hand.length !== HAND_SIZE + 1) return;

        try {
          const decision = decideBotDiscardOrDeclare(
            afterDraw.hand,
            this.wildJokerRank,
            afterDraw.justDrewFromOpenId ?? undefined,
          );

          if (decision.action === 'declare') {
            const res = this.declare(
              bot.id,
              decision.discardCard.id,
              decision.declaredGroups.map((g) => g.map((c) => c.id)),
            );
            if (!res.error) return;
          }

          const discardRes = this.discard(bot.id, decision.discardCard.id);
          if (!discardRes.error) return;
        } catch {
          // fallback below ensures bot turn never stalls
        }

        const safeCard =
          afterDraw.hand.find((c) => c.id !== afterDraw.justDrewFromOpenId) ??
          afterDraw.hand[afterDraw.hand.length - 1];
        if (safeCard) {
          this.discard(bot.id, safeCard.id);
        }
      }, BOT_DISCARD_DELAY_MS);

      this.botTimers.push(t2);
    }, BOT_DRAW_DELAY_MS);

    this.botTimers.push(t1);
  }

  /**
   * Produces a strictly sanitized room state for a single viewer.
   * Never leaks opponent hands, tokens, or Closed Pile contents.
   */
  getStateForViewer(viewerId: string): ClientRoomState {
    const viewer = this.players.find((p) => p.id === viewerId);
    const current = this.players[this.currentTurnIndex];

    return {
      roomCode: this.roomCode,
      phase: this.phase,
      turnSubPhase: this.turnSubPhase,
      roundNumber: this.roundNumber,
      turnDeadline: this.turnDeadline,
      currentTurnPlayerId:
        this.phase === 'playing' && current ? current.id : null,
      wildJokerCard: this.wildJokerCard,
      wildJokerRank: this.wildJokerRank,
      closedPileCount: this.closedPile.length,
      openPileCount: this.openPile.length,
      topOpenCard: this.openPile[this.openPile.length - 1] ?? null,
      statusMessage: this.statusMessage,
      selfId: viewerId,
      selfGroups: viewer ? viewer.groups : [],
      selfJustDrewFromOpenId: viewer ? viewer.justDrewFromOpenId : null,
      selfLastDrawnCardId: viewer ? viewer.lastDrawnCardId : null,
      players: this.players.map((p) => ({
        id: p.id,
        name: p.name,
        avatar: p.avatar,
        isBot: p.isBot,
        isHost: p.isHost,
        connected: p.connected,
        seatIndex: p.seatIndex,
        status: p.status,
        cardCount: p.hand.length,
        drawsCount: p.drawsCount,
        roundPoints: p.roundPoints,
        totalSessionPoints: p.totalSessionPoints,
      })),
      roundSummary: this.phase === 'round_over' ? this.roundSummary : null,
    };
  }

  broadcastState(): void {
    if (!this.io) return;
    for (const player of this.players) {
      if (!player.isBot && player.socketId && player.connected) {
        this.io.to(player.socketId).emit(
          'room:state',
          this.getStateForViewer(player.id),
        );
      }
    }
  }
}
