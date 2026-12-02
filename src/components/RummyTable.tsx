import {
  Bot,
  CheckCircle2,
  Clock,
  Flag,
  FolderPlus,
  Layers,
  LogOut,
  Play,
  QrCode,
  RotateCcw,
  Send,
  Sparkles,
  Trophy,
  Undo2,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react';
import { isPrintedJoker } from '../../deck.ts';
import {
  calculateHandPenalty,
  calculateRawCardPoints,
} from '../../scorer.ts';
import {
  HAND_SIZE,
  SUITS,
  type Card,
  type Rank,
} from '../../types.ts';
import { validateHand, validateMeld } from '../../validator.ts';
import { PlayingCard } from './PlayingCard.tsx';
import {
  ScoreboardModal,
  type RoundEndSummary,
} from './ScoreboardModal.tsx';

export interface TableOpponent {
  id: string;
  name: string;
  avatar: string;
  isBot: boolean;
  connected: boolean;
  status: string;
  cardCount: number;
  totalSessionPoints: number;
  isCurrentTurn: boolean;
}

interface RummyTableProps {
  mode: 'solo' | 'multiplayer';
  roomCode?: string;
  roundNumber: number;
  phase: 'waiting' | 'playing' | 'round_over';
  turnSubPhase: 'draw' | 'discard';
  isMyTurn: boolean;
  isHost: boolean;
  turnDeadline: number | null;
  statusMessage: string;
  wildJokerCard: Card | null;
  wildJokerRank: Rank | null;
  closedPileCount: number;
  openPileCount: number;
  topOpenCard: Card | null;
  selfId: string;
  selfGroups: Card[][];
  selfDrawsCount: number;
  selfTotalPoints: number;
  selfJustDrewFromOpenId: string | null;
  selfLastDrawnCardId: string | null;
  opponents: TableOpponent[];
  roundSummary: RoundEndSummary | null;
  onUpdateGroups: (nextGroups: Card[][]) => void;
  onDrawClosed: () => void;
  onDrawOpen: () => void;
  onDiscard: (cardId: string) => void;
  onDeclare: (finishCardId: string) => void;
  onDrop: () => void;
  onNextRound: () => void;
  onResetMatch: () => void;
  onLeaveTable: () => void;
  onAddBot?: () => void;
  onRemoveBot?: () => void;
  onStartGame?: () => void;
  onOpenInvite?: () => void;
}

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

export function sortCardsIntoSuitGroups(cards: readonly Card[]): Card[][] {
  const groups: Card[][] = [];
  for (const suit of SUITS) {
    const suited = cards
      .filter((c) => !isPrintedJoker(c) && c.suit === suit)
      .sort((a, b) => RANK_ORDER[a.rank as Rank] - RANK_ORDER[b.rank as Rank]);
    if (suited.length > 0) groups.push(suited);
  }
  const jokers = cards.filter((c) => isPrintedJoker(c));
  if (jokers.length > 0) groups.push(jokers);
  return groups;
}

function removeCardsById(
  groups: readonly (readonly Card[])[],
  ids: ReadonlySet<string>,
): Card[][] {
  return groups
    .map((g) => g.filter((c) => !ids.has(c.id)))
    .filter((g) => g.length > 0);
}

export function RummyTable({
  mode,
  roomCode,
  roundNumber,
  phase,
  turnSubPhase,
  isMyTurn,
  isHost,
  turnDeadline,
  statusMessage,
  wildJokerCard,
  wildJokerRank,
  closedPileCount,
  openPileCount,
  topOpenCard,
  selfId,
  selfGroups,
  selfDrawsCount,
  selfTotalPoints,
  selfJustDrewFromOpenId,
  selfLastDrawnCardId,
  opponents,
  roundSummary,
  onUpdateGroups,
  onDrawClosed,
  onDrawOpen,
  onDiscard,
  onDeclare,
  onDrop,
  onNextRound,
  onResetMatch,
  onLeaveTable,
  onAddBot,
  onRemoveBot,
  onStartGame,
  onOpenInvite,
}: RummyTableProps) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [draggedCardId, setDraggedCardId] = useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Turn countdown display for multiplayer
  useEffect(() => {
    if (!turnDeadline || phase !== 'playing') {
      setSecondsLeft(null);
      return;
    }
    const update = () => {
      const rem = Math.max(0, Math.ceil((turnDeadline - Date.now()) / 1000));
      setSecondsLeft(rem);
    };
    update();
    const timer = window.setInterval(update, 500);
    return () => window.clearInterval(timer);
  }, [turnDeadline, phase]);

  // Clear stale selections if cards leave hand (e.g. discard/new round)
  const allPlayerCards = useMemo(() => selfGroups.flat(), [selfGroups]);
  useEffect(() => {
    const validSet = new Set(allPlayerCards.map((c) => c.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [allPlayerCards]);

  const playerCardCount = allPlayerCards.length;

  const groupValidations = useMemo(
    () =>
      selfGroups.map((group) => ({
        group,
        meld: validateMeld(group, wildJokerRank),
        points: calculateRawCardPoints(group, wildJokerRank),
      })),
    [selfGroups, wildJokerRank],
  );

  const handEvaluation = useMemo(() => {
    if (playerCardCount === HAND_SIZE) {
      const validation = validateHand(selfGroups, wildJokerRank);
      const penalty = calculateHandPenalty(selfGroups, wildJokerRank);
      return {
        is13Valid: validation.isValid,
        pureCount: validation.pureSequenceCount,
        seqCount: validation.totalSequenceCount,
        penaltyPoints: validation.isValid ? 0 : penalty.totalPoints,
      };
    }

    const pureCount = groupValidations.filter(
      (g) => g.meld.type === 'PURE_SEQUENCE',
    ).length;
    const seqCount = groupValidations.filter(
      (g) =>
        g.meld.possibleTypes.includes('PURE_SEQUENCE') ||
        g.meld.possibleTypes.includes('IMPURE_SEQUENCE'),
    ).length;
    const rawInvalidPts = groupValidations
      .filter((g) => !(pureCount >= 1 && g.meld.isValid))
      .reduce((sum, g) => sum + g.points, 0);

    return {
      is13Valid: false,
      pureCount,
      seqCount,
      penaltyPoints: Math.min(80, rawInvalidPts),
    };
  }, [selfGroups, wildJokerRank, groupValidations, playerCardCount]);

  const toggleCardSelection = (cardId: string) => {
    if (phase !== 'playing') return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  };

  const handleSortBySuit = () => {
    if (phase !== 'playing') return;
    onUpdateGroups(sortCardsIntoSuitGroups(allPlayerCards));
    setSelectedIds(new Set());
  };

  const handleGroupSelected = () => {
    if (selectedIds.size === 0 || phase !== 'playing') return;
    const selectedCards = allPlayerCards.filter((c) => selectedIds.has(c.id));
    const remaining = removeCardsById(selfGroups, selectedIds);
    onUpdateGroups([...remaining, selectedCards]);
    setSelectedIds(new Set());
  };

  const handleMoveSelectedToGroup = (targetGroupIndex: number) => {
    if (selectedIds.size === 0 || phase !== 'playing') return;
    const selectedCards = allPlayerCards.filter((c) => selectedIds.has(c.id));
    const nextGroups = selfGroups
      .map((g, idx) =>
        idx === targetGroupIndex
          ? [...g.filter((c) => !selectedIds.has(c.id)), ...selectedCards]
          : g.filter((c) => !selectedIds.has(c.id)),
      )
      .filter((g) => g.length > 0);
    onUpdateGroups(nextGroups);
    setSelectedIds(new Set());
  };

  const handleDropCardOnGroup = (
    e: DragEvent<HTMLDivElement>,
    targetGroupIndex: number | 'new',
  ) => {
    e.preventDefault();
    const cardId = e.dataTransfer.getData('text/plain') || draggedCardId;
    setDraggedCardId(null);
    if (!cardId || phase !== 'playing') return;

    const cardObj = allPlayerCards.find((c) => c.id === cardId);
    if (!cardObj) return;

    if (targetGroupIndex === 'new') {
      const stripped = removeCardsById(selfGroups, new Set([cardId]));
      onUpdateGroups([...stripped, [cardObj]]);
    } else {
      const nextGroups = selfGroups
        .map((g, idx) =>
          idx === targetGroupIndex
            ? [...g.filter((c) => c.id !== cardId), cardObj]
            : g.filter((c) => c.id !== cardId),
        )
        .filter((g) => g.length > 0);
      onUpdateGroups(nextGroups);
    }

    setSelectedIds((prev) => {
      if (!prev.has(cardId)) return prev;
      const next = new Set(prev);
      next.delete(cardId);
      return next;
    });
  };

  const handleDiscardClick = () => {
    if (!isMyTurn || turnSubPhase !== 'discard') return;
    if (selectedIds.size !== 1) {
      showToast('Select exactly 1 card to discard.');
      return;
    }
    const [discardId] = [...selectedIds];
    if (selfJustDrewFromOpenId === discardId) {
      showToast(
        'You cannot discard the exact card you just picked from the Open Pile.',
      );
      return;
    }
    setSelectedIds(new Set());
    onDiscard(discardId);
  };

  const handleDeclareClick = () => {
    if (!isMyTurn || turnSubPhase !== 'discard') return;
    if (playerCardCount !== HAND_SIZE + 1) return;
    if (selectedIds.size !== 1) {
      showToast('Select the 14th card you want to discard, then tap Declare.');
      return;
    }
    const [finishId] = [...selectedIds];
    setSelectedIds(new Set());
    onDeclare(finishId);
  };

  const isPlayerDraw =
    phase === 'playing' && isMyTurn && turnSubPhase === 'draw';
  const isPlayerDiscard =
    phase === 'playing' &&
    isMyTurn &&
    turnSubPhase === 'discard' &&
    playerCardCount === HAND_SIZE + 1;
  const dropPointsLabel = selfDrawsCount === 0 ? 20 : 40;
  const totalSeats = opponents.length + 1;
  const hasBots = opponents.some((o) => o.isBot);

  return (
    <div className="casino-rail flex h-[100dvh] w-full flex-col p-1 sm:p-2">
      <div className="casino-felt relative flex flex-1 flex-col overflow-hidden rounded-2xl border-2 border-amber-500/35 px-2 py-1.5 sm:px-4 sm:py-2.5 shadow-2xl">
        {/* Top Bar: Brand/Room + Opponents Strip + Controls */}
        <header className="flex items-center justify-between gap-2 border-b border-white/10 pb-1.5">
          {/* Left: Room / Score info */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-black/30 px-2 py-1">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              <span className="text-[11px] sm:text-xs font-extrabold tracking-wide text-amber-100">
                {mode === 'multiplayer' && roomCode ? roomCode : 'SOLO'}
              </span>
              {roundNumber > 0 && (
                <span className="rounded bg-amber-400/20 px-1 text-[10px] font-bold text-amber-300">
                  R{roundNumber}
                </span>
              )}
            </div>

            <div className="rounded-lg border border-white/10 bg-black/25 px-2 py-1 text-[10px] sm:text-xs text-emerald-100">
              You: <strong className="text-amber-300">{selfTotalPoints}</strong>
            </div>
          </div>

          {/* Center: 1 to 5 Opponent Seats */}
          <div className="no-scrollbar flex flex-1 items-center justify-center gap-1.5 overflow-x-auto px-1">
            {opponents.map((opp) => (
              <div
                key={opp.id}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-2 py-1 transition ${
                  opp.isCurrentTurn
                    ? 'border-amber-300 bg-amber-400/15 shadow-[0_0_12px_rgba(251,191,36,0.28)]'
                    : 'border-white/15 bg-black/30'
                } ${!opp.connected ? 'opacity-55' : ''}`}
              >
                <span className="text-sm leading-none">{opp.avatar}</span>
                <div className="leading-tight">
                  <div className="flex items-center gap-1 text-[10px] font-bold text-white">
                    <span className="max-w-[68px] truncate">{opp.name}</span>
                    {opp.isBot && (
                      <Bot className="h-2.5 w-2.5 text-emerald-300 shrink-0" />
                    )}
                    <span className="text-amber-200/80">({opp.totalSessionPoints})</span>
                  </div>
                  <div className="text-[9px] text-emerald-200/75">
                    {opp.status === 'dropped'
                      ? 'Dropped'
                      : opp.status === 'wrong_show'
                        ? 'Wrong Show'
                        : !opp.connected
                          ? 'Reconnecting…'
                          : phase === 'playing'
                            ? `${opp.cardCount} cards`
                            : 'Ready'}
                  </div>
                </div>
                {phase === 'playing' && opponents.length === 1 && (
                  <div className="hidden sm:flex items-center pl-1">
                    {Array.from({ length: Math.min(opp.cardCount, 6) }).map(
                      (_, idx) => (
                        <div key={idx} className={idx > 0 ? '-ml-5' : ''}>
                          <PlayingCard faceDown size="xs" />
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>

          {/* Right: Invite / Leave / Reset */}
          <div className="flex items-center gap-1.5 shrink-0">
            {mode === 'multiplayer' && onOpenInvite && (
              <button
                type="button"
                onClick={onOpenInvite}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-400/35 bg-amber-400/15 px-2 py-1 text-[10px] sm:text-xs font-bold text-amber-200 hover:bg-amber-400/25 cursor-pointer"
              >
                <QrCode className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Invite</span>
              </button>
            )}

            {mode === 'solo' && (
              <button
                type="button"
                onClick={onResetMatch}
                className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-2 py-1 text-[10px] sm:text-xs font-semibold text-white/85 hover:bg-white/10 cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden sm:inline">Reset</span>
              </button>
            )}

            <button
              type="button"
              onClick={onLeaveTable}
              title="Back to Lobby"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/25 px-2 py-1 text-[10px] sm:text-xs font-semibold text-white/80 hover:bg-white/10 cursor-pointer"
            >
              <LogOut className="h-3 w-3" />
              <span className="hidden sm:inline">Lobby</span>
            </button>
          </div>
        </header>

        {/* Center Felt Arena */}
        {phase === 'waiting' ? (
          <main className="flex flex-1 flex-col items-center justify-center gap-3 p-3 text-center">
            <div className="rounded-2xl border border-amber-400/30 bg-black/35 px-5 py-4 max-w-md w-full space-y-3">
              <div className="text-xs font-bold uppercase tracking-wider text-emerald-200/80">
                Room Code
              </div>
              <div className="font-mono text-3xl font-black tracking-[0.25em] text-amber-300">
                {roomCode}
              </div>
              <p className="text-xs text-emerald-100/80">
                {totalSeats}/6 Players Seated • {statusMessage}
              </p>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {onOpenInvite && (
                  <button
                    type="button"
                    onClick={onOpenInvite}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-400/20 px-3 py-2 text-xs font-bold text-amber-200 hover:bg-amber-400/30 cursor-pointer"
                  >
                    <QrCode className="h-4 w-4" />
                    Share QR / Link
                  </button>
                )}

                {isHost && onAddBot && totalSeats < 6 && (
                  <button
                    type="button"
                    onClick={onAddBot}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold text-white hover:bg-white/15 cursor-pointer"
                  >
                    <UserPlus className="h-4 w-4 text-emerald-300" />
                    Add Bot
                  </button>
                )}

                {isHost && onRemoveBot && hasBots && (
                  <button
                    type="button"
                    onClick={onRemoveBot}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 py-2 text-xs font-bold text-white/80 hover:bg-white/15 cursor-pointer"
                  >
                    <UserMinus className="h-4 w-4 text-rose-300" />
                    Remove Bot
                  </button>
                )}
              </div>

              {isHost ? (
                <button
                  type="button"
                  disabled={totalSeats < 2}
                  onClick={onStartGame}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 px-4 py-2.5 text-sm font-extrabold text-amber-950 shadow-lg hover:brightness-105 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Play className="h-4 w-4" />
                  {totalSeats < 2
                    ? 'Need 2+ Players (Invite or Add Bot)'
                    : `Deal Round 1 (${totalSeats} Players)`}
                </button>
              ) : (
                <div className="rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-amber-200/85">
                  Waiting for the host to deal Round 1…
                </div>
              )}
            </div>
          </main>
        ) : (
          <main className="relative flex flex-1 flex-col items-center justify-center gap-2 py-1 min-h-0">
            {/* Status + Timer Ticker */}
            <div className="flex items-center gap-2 rounded-full border border-white/15 bg-black/35 px-3 py-0.5 text-[10px] sm:text-xs font-medium text-emerald-100 shadow">
              <span
                className={`h-2 w-2 rounded-full ${
                  isMyTurn
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-amber-400 animate-ping'
                }`}
              />
              <span className="truncate max-w-[75vw] sm:max-w-lg">
                {statusMessage}
              </span>
              {secondsLeft !== null && (
                <span
                  className={`inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.2 text-[10px] font-bold ${
                    secondsLeft <= 10
                      ? 'bg-rose-500/30 text-rose-200'
                      : 'bg-white/10 text-amber-200'
                  }`}
                >
                  <Clock className="h-2.5 w-2.5" />
                  {secondsLeft}s
                </span>
              )}
            </div>

            {/* Piles Row: Closed Deck + Tucked Wild Card Joker + Open Pile */}
            <div className="flex items-center justify-center gap-8 sm:gap-14 my-0.5">
              <div className="flex flex-col items-center gap-1">
                <div className="relative flex items-center">
                  {wildJokerCard && (
                    <div
                      className="absolute -left-7 sm:-left-9 top-1/2 -translate-y-1/2 -rotate-90 origin-center opacity-95 pointer-events-none"
                      aria-label={`Wild Card Joker: ${wildJokerCard.rank}`}
                    >
                      <PlayingCard
                        card={wildJokerCard}
                        wildJokerRank={wildJokerRank}
                        size="sm"
                      />
                    </div>
                  )}

                  <div className="relative z-10">
                    <div className="absolute top-1 left-1 h-full w-full rounded-lg border border-amber-300/30 bg-red-950/70" />
                    <PlayingCard
                      faceDown
                      size="lg"
                      onClick={isPlayerDraw ? onDrawClosed : undefined}
                      className={
                        isPlayerDraw
                          ? 'ring-2 ring-emerald-300/80 shadow-[0_0_20px_rgba(110,231,183,0.45)]'
                          : 'opacity-90'
                      }
                    />
                    <span className="absolute -bottom-1.5 right-1/2 translate-x-1/2 rounded-full border border-amber-300/40 bg-black/80 px-1.5 py-0.2 text-[9px] font-bold text-amber-200">
                      {closedPileCount}
                    </span>
                  </div>
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold text-emerald-100/85">
                  <span>Closed</span>
                  {wildJokerRank && (
                    <span className="rounded bg-amber-400/20 px-1.5 py-0.2 text-[9px] font-bold text-amber-300 border border-amber-400/30">
                      Wild: {wildJokerRank}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col items-center gap-1">
                <div className="relative">
                  {topOpenCard ? (
                    <>
                      {openPileCount > 1 && (
                        <div className="absolute top-0.5 -left-1 h-full w-full rounded-lg border border-stone-400/40 bg-stone-200/70 -rotate-3" />
                      )}
                      <PlayingCard
                        card={topOpenCard}
                        wildJokerRank={wildJokerRank}
                        size="lg"
                        onClick={isPlayerDraw ? onDrawOpen : undefined}
                        className={
                          isPlayerDraw
                            ? 'ring-2 ring-amber-300/80 shadow-[0_0_20px_rgba(252,211,77,0.4)]'
                            : ''
                        }
                      />
                    </>
                  ) : (
                    <div className="flex w-[58px] h-[84px] sm:w-[68px] sm:h-[96px] md:w-[74px] md:h-[104px] items-center justify-center rounded-lg border-2 border-dashed border-white/25 bg-black/20 text-[10px] text-white/45">
                      Empty
                    </div>
                  )}
                  <span className="absolute -bottom-1.5 right-1/2 translate-x-1/2 rounded-full border border-white/20 bg-black/80 px-1.5 py-0.2 text-[9px] font-bold text-white/90">
                    {openPileCount}
                  </span>
                </div>
                <span className="mt-1 text-[10px] font-semibold text-emerald-100/85">
                  Open Pile
                </span>
              </div>
            </div>

            {toast && (
              <div className="pointer-events-none absolute bottom-1 z-30 rounded-full border border-amber-400/40 bg-black/85 px-3 py-1 text-[11px] font-semibold text-amber-200 shadow-lg">
                {toast}
              </div>
            )}
          </main>
        )}

        {/* Bottom Player Hand Zone (shown during playing/round_over) */}
        {phase !== 'waiting' && (
          <section className="flex flex-col gap-1.5 border-t border-white/10 pt-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 text-[10px] sm:text-xs">
                <span className="font-bold text-white">
                  Your Hand ({playerCardCount})
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                    handEvaluation.pureCount >= 1
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                      : 'bg-white/5 text-white/70 border-white/15'
                  }`}
                >
                  Pure: {handEvaluation.pureCount}/1
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold border ${
                    handEvaluation.seqCount >= 2
                      ? 'bg-sky-500/20 text-sky-300 border-sky-400/40'
                      : 'bg-white/5 text-white/70 border-white/15'
                  }`}
                >
                  Seq: {handEvaluation.seqCount}/2
                </span>
                {handEvaluation.is13Valid ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-extrabold text-emerald-200 border border-emerald-400/50">
                    <CheckCircle2 className="h-3 w-3" />
                    Valid Hand!
                  </span>
                ) : (
                  <span className="rounded-full bg-black/35 px-2 py-0.5 text-[10px] font-semibold text-amber-200/85 border border-white/10">
                    Deadwood: {handEvaluation.penaltyPoints} pts
                  </span>
                )}
              </div>

              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  <Undo2 className="h-3 w-3" />
                  Clear ({selectedIds.size})
                </button>
              )}
            </div>

            {/* Card Groups */}
            <div className="no-scrollbar flex items-end gap-2.5 sm:gap-3.5 overflow-x-auto px-1 pt-3 pb-1">
              {groupValidations.map(({ group, meld, points }, groupIdx) => {
                let badgeClasses =
                  'bg-rose-500/25 text-rose-200 border-rose-400/40';
                let badgeLabel = `Invalid • ${points} pts`;

                if (meld.type === 'PURE_SEQUENCE') {
                  badgeClasses =
                    'bg-emerald-500/25 text-emerald-200 border-emerald-400/45';
                  badgeLabel = 'Pure Sequence ✓';
                } else if (meld.type === 'IMPURE_SEQUENCE') {
                  badgeClasses =
                    'bg-sky-500/25 text-sky-200 border-sky-400/45';
                  badgeLabel = 'Impure Sequence ✓';
                } else if (meld.type === 'SET') {
                  badgeClasses =
                    'bg-amber-500/25 text-amber-200 border-amber-400/45';
                  badgeLabel = 'Set ✓';
                }

                return (
                  <div
                    key={groupIdx}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => handleDropCardOnGroup(e, groupIdx)}
                    className="flex shrink-0 flex-col items-start gap-1 rounded-xl border border-white/10 bg-black/25 px-1.5 pb-1.5 pt-1"
                  >
                    <div className="flex w-full items-center justify-between gap-1.5">
                      <span
                        className={`whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] sm:text-[10px] font-bold leading-none ${badgeClasses}`}
                      >
                        {badgeLabel}
                      </span>
                      {selectedIds.size > 0 && phase === 'playing' && (
                        <button
                          type="button"
                          onClick={() => handleMoveSelectedToGroup(groupIdx)}
                          className="rounded bg-amber-400/20 px-1.5 py-0.5 text-[9px] font-bold text-amber-200 border border-amber-300/35 hover:bg-amber-400/35 cursor-pointer"
                        >
                          +Move
                        </button>
                      )}
                    </div>

                    <div className="flex items-end pt-1">
                      {group.map((c, cardIdx) => (
                        <div
                          key={c.id}
                          className={cardIdx > 0 ? '-ml-5 sm:-ml-6' : ''}
                        >
                          <PlayingCard
                            card={c}
                            wildJokerRank={wildJokerRank}
                            selected={selectedIds.has(c.id)}
                            size="lg"
                            draggable={phase === 'playing'}
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', c.id);
                              setDraggedCardId(c.id);
                            }}
                            onClick={() => toggleCardSelection(c.id)}
                            badgeText={
                              c.id === selfLastDrawnCardId ? 'NEW' : undefined
                            }
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}

              {draggedCardId && (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => handleDropCardOnGroup(e, 'new')}
                  className="flex h-[108px] w-20 shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-amber-300/50 bg-amber-400/10 text-center text-[10px] font-bold text-amber-200"
                >
                  + New Group
                </div>
              )}
            </div>

            {/* Action Buttons Dock */}
            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleSortBySuit}
                  disabled={phase !== 'playing'}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-white hover:bg-white/15 disabled:opacity-40 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Layers className="h-3.5 w-3.5 text-emerald-300" />
                  Sort
                </button>

                <button
                  type="button"
                  onClick={handleGroupSelected}
                  disabled={selectedIds.size === 0 || phase !== 'playing'}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-amber-500/20 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-40 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Group
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onDrop}
                  disabled={!isPlayerDraw}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/35 bg-rose-600/25 px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold text-rose-200 hover:bg-rose-600/35 disabled:opacity-40 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Flag className="h-3.5 w-3.5" />
                  Drop (-{dropPointsLabel})
                </button>

                <button
                  type="button"
                  onClick={handleDiscardClick}
                  disabled={!isPlayerDiscard || selectedIds.size !== 1}
                  className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/25 px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-bold text-sky-100 hover:bg-sky-500/35 disabled:opacity-40 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Send className="h-3.5 w-3.5" />
                  Discard
                </button>

                <button
                  type="button"
                  onClick={handleDeclareClick}
                  disabled={!isPlayerDiscard}
                  className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 px-3 sm:px-4 py-1.5 text-[11px] sm:text-xs font-extrabold text-amber-950 shadow-md hover:brightness-105 disabled:opacity-40 active:scale-95 cursor-pointer disabled:cursor-not-allowed"
                >
                  <Trophy className="h-3.5 w-3.5" />
                  Declare
                </button>
              </div>
            </div>
          </section>
        )}
      </div>

      {roundSummary && (
        <ScoreboardModal
          summary={roundSummary}
          roundNumber={roundNumber}
          selfId={selfId}
          canControlRound={mode === 'solo' || isHost}
          onNextRound={onNextRound}
          onNewMatch={onResetMatch}
        />
      )}
    </div>
  );
}
