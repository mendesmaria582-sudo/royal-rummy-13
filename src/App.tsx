import { useEffect, useRef, useState } from 'react';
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
} from '../deck.ts';
import {
  calculateDropPenalty,
  calculateHandPenalty,
  calculateInvalidDeclarationPenalty,
} from '../scorer.ts';
import type { ClientRoomState } from '../server/room.ts';
import { HAND_SIZE, type Card, type Rank } from '../types.ts';
import { validateHand } from '../validator.ts';
import { InviteModal } from './components/InviteModal.tsx';
import { Lobby } from './components/Lobby.tsx';
import {
  RummyTable,
  sortCardsIntoSuitGroups,
} from './components/RummyTable.tsx';
import type { RoundEndSummary } from './components/ScoreboardModal.tsx';
import {
  clearTabSession,
  loadTabSession,
  saveTabSession,
  socket,
} from './socket.ts';

interface SoloGameState {
  roundNumber: number;
  closedPile: Card[];
  openPile: Card[];
  wildJokerCard: Card;
  wildJokerRank: Rank;
  playerGroups: Card[][];
  botHand: Card[];
  turn: 'player' | 'bot';
  turnSubPhase: 'draw' | 'discard';
  phase: 'playing' | 'round_over';
  playerDrawsCount: number;
  justDrewFromOpenId: string | null;
  lastDrawnCardId: string | null;
  botStatus: string;
  statusMessage: string;
  sessionScores: { player: number; bot: number };
  roundSummary: RoundEndSummary | null;
}

function createInitialSoloState(
  roundNumber: number,
  sessionScores = { player: 0, bot: 0 },
): SoloGameState {
  const dealt = dealGame(2);
  return {
    roundNumber,
    closedPile: dealt.closedPile,
    openPile: dealt.openPile,
    wildJokerCard: dealt.wildJokerCard,
    wildJokerRank: dealt.wildJokerRank,
    playerGroups: sortCardsIntoSuitGroups(dealt.hands[0]),
    botHand: dealt.hands[1],
    turn: 'player',
    turnSubPhase: 'draw',
    phase: 'playing',
    playerDrawsCount: 0,
    justDrewFromOpenId: null,
    lastDrawnCardId: null,
    botStatus: 'Waiting',
    statusMessage: 'Your turn — Tap Closed Deck or Open Pile to draw a card.',
    sessionScores,
    roundSummary: null,
  };
}

function formatCardShort(card: Card): string {
  if (card.isPrintedJoker) return 'Printed Joker';
  const suit =
    card.suit === 'spades'
      ? '♠'
      : card.suit === 'hearts'
        ? '♥'
        : card.suit === 'diamonds'
          ? '♦'
          : '♣';
  return `${card.rank}${suit}`;
}

export function App() {
  const [mode, setMode] = useState<'lobby' | 'solo' | 'multiplayer'>('lobby');
  const [connected, setConnected] = useState(socket.connected);
  const [lobbyBusy, setLobbyBusy] = useState(false);
  const [lobbyError, setLobbyError] = useState<string | null>(null);
  const [roomState, setRoomState] = useState<ClientRoomState | null>(null);
  const [showInvite, setShowInvite] = useState(false);

  const [solo, setSolo] = useState<SoloGameState>(() =>
    createInitialSoloState(1),
  );
  const soloRef = useRef(solo);
  soloRef.current = solo;

  const initialRoomCode = (() => {
    try {
      return (
        new URLSearchParams(window.location.search).get('room') || ''
      )
        .trim()
        .toUpperCase();
    } catch {
      return '';
    }
  })();

  // Socket.IO connection + automatic tab-session reconnection
  useEffect(() => {
    const onConnect = () => {
      setConnected(true);
      const saved = loadTabSession();
      if (saved?.roomCode && saved?.playerToken) {
        socket.emit(
          'room:reconnect',
          {
            roomCode: saved.roomCode,
            playerToken: saved.playerToken,
          },
          (res: { ok?: boolean; state?: ClientRoomState }) => {
            if (res?.ok && res.state) {
              setRoomState(res.state);
              setMode('multiplayer');
            } else {
              clearTabSession();
            }
          },
        );
      }
    };

    const onDisconnect = () => {
      setConnected(false);
    };

    const onRoomState = (nextState: ClientRoomState) => {
      setRoomState(nextState);
    };

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('room:state', onRoomState);

    if (socket.connected) {
      onConnect();
    }

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('room:state', onRoomState);
    };
  }, []);

  // Solo AI Bot turn driver (keyed only on mode/turn/phase so mid-turn draw update never cancels discard)
  useEffect(() => {
    if (
      mode !== 'solo' ||
      solo.turn !== 'bot' ||
      solo.phase === 'round_over'
    ) {
      return;
    }

    let cancelled = false;
    let discardTimer: number | null = null;

    const drawTimer = window.setTimeout(() => {
      if (cancelled) return;
      const snap = soloRef.current;

      const topOpen = snap.openPile[snap.openPile.length - 1];
      const drawChoice = decideBotDraw(
        snap.botHand,
        topOpen,
        snap.wildJokerRank,
      );

      let drawnCard: Card;
      let nextPiles: { closedPile: Card[]; openPile: Card[] };
      let forbiddenId: string | undefined;

      if (drawChoice === 'open' && snap.openPile.length > 0) {
        const res = drawFromOpenPile({
          closedPile: snap.closedPile,
          openPile: snap.openPile,
        });
        drawnCard = res.card;
        nextPiles = res.state;
        forbiddenId = drawnCard.id;
      } else {
        const res = drawFromClosedPile({
          closedPile: snap.closedPile,
          openPile: snap.openPile,
        });
        drawnCard = res.card;
        nextPiles = res.state;
      }

      const botHand14 = [...snap.botHand, drawnCard];
      const drawLabel = drawChoice === 'open' ? 'Open Pile' : 'Closed Deck';

      setSolo((prev) => ({
        ...prev,
        closedPile: nextPiles.closedPile,
        openPile: nextPiles.openPile,
        botHand: botHand14,
        botStatus: `Drew from ${drawLabel}`,
        statusMessage: `Bot drew from ${drawLabel}…`,
      }));

      discardTimer = window.setTimeout(() => {
        if (cancelled) return;
        const latest = soloRef.current;

        try {
          const decision = decideBotDiscardOrDeclare(
            botHand14,
            latest.wildJokerRank,
            forbiddenId,
          );
          const afterDiscard = discardToOpenPile(nextPiles, decision.discardCard);

          if (decision.action === 'declare') {
            const playerPenalty = calculateHandPenalty(
              latest.playerGroups,
              latest.wildJokerRank,
            );
            const nextScores = {
              player: latest.sessionScores.player + playerPenalty.totalPoints,
              bot: latest.sessionScores.bot,
            };

            setSolo((prev) => ({
              ...prev,
              closedPile: afterDiscard.closedPile,
              openPile: afterDiscard.openPile,
              botHand: decision.declaredGroups.flat(),
              phase: 'round_over',
              botStatus: 'Declared!',
              statusMessage: `Bot declared! You scored ${playerPenalty.totalPoints} penalty pts.`,
              sessionScores: nextScores,
              roundSummary: {
                title: 'Bot Wins the Round',
                subtitle: `Bot discarded ${formatCardShort(decision.discardCard)} and declared a valid hand.`,
                wildJokerRank: prev.wildJokerRank,
                players: [
                  {
                    id: 'solo-player',
                    label: 'Your Hand',
                    avatar: '👑',
                    groups: prev.playerGroups,
                    roundPoints: playerPenalty.totalPoints,
                    totalSessionPoints: nextScores.player,
                    isWinner: false,
                  },
                  {
                    id: 'solo-bot',
                    label: 'AI Bot Hand',
                    avatar: '🤖',
                    groups: decision.declaredGroups,
                    roundPoints: 0,
                    totalSessionPoints: nextScores.bot,
                    isWinner: true,
                  },
                ],
              },
            }));
          } else {
            const nextBot13 = botHand14.filter(
              (c) => c.id !== decision.discardCard.id,
            );
            const cardText = formatCardShort(decision.discardCard);
            setSolo((prev) => ({
              ...prev,
              closedPile: afterDiscard.closedPile,
              openPile: afterDiscard.openPile,
              botHand: nextBot13,
              turn: 'player',
              turnSubPhase: 'draw',
              justDrewFromOpenId: null,
              botStatus: `Discarded ${cardText}`,
              statusMessage: `Bot discarded ${cardText}. Your turn to draw!`,
            }));
          }
        } catch {
          const fallbackCard =
            botHand14.find((c) => c.id !== forbiddenId) ??
            botHand14[botHand14.length - 1];
          const afterDiscard = discardToOpenPile(nextPiles, fallbackCard);
          const nextBot13 = botHand14.filter((c) => c.id !== fallbackCard.id);
          const cardText = formatCardShort(fallbackCard);
          setSolo((prev) => ({
            ...prev,
            closedPile: afterDiscard.closedPile,
            openPile: afterDiscard.openPile,
            botHand: nextBot13,
            turn: 'player',
            turnSubPhase: 'draw',
            justDrewFromOpenId: null,
            botStatus: `Discarded ${cardText}`,
            statusMessage: `Bot discarded ${cardText}. Your turn to draw!`,
          }));
        }
      }, 250);
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(drawTimer);
      if (discardTimer !== null) window.clearTimeout(discardTimer);
    };
  }, [mode, solo.turn, solo.phase]);

  // Lobby Handlers
  const handleCreateRoom = (name: string, avatar: string) => {
    setLobbyBusy(true);
    setLobbyError(null);
    socket.emit(
      'room:create',
      { name, avatar },
      (res: {
        ok?: boolean;
        roomCode?: string;
        playerId?: string;
        playerToken?: string;
        state?: ClientRoomState;
        error?: string;
      }) => {
        setLobbyBusy(false);
        if (res?.ok && res.state && res.roomCode && res.playerId && res.playerToken) {
          saveTabSession({
            roomCode: res.roomCode,
            playerId: res.playerId,
            playerToken: res.playerToken,
          });
          setRoomState(res.state);
          setMode('multiplayer');
        } else {
          setLobbyError(res?.error || 'Could not create table.');
        }
      },
    );
  };

  const handleJoinRoom = (roomCode: string, name: string, avatar: string) => {
    setLobbyBusy(true);
    setLobbyError(null);
    socket.emit(
      'room:join',
      { roomCode, name, avatar },
      (res: {
        ok?: boolean;
        roomCode?: string;
        playerId?: string;
        playerToken?: string;
        state?: ClientRoomState;
        error?: string;
      }) => {
        setLobbyBusy(false);
        if (res?.ok && res.state && res.roomCode && res.playerId && res.playerToken) {
          saveTabSession({
            roomCode: res.roomCode,
            playerId: res.playerId,
            playerToken: res.playerToken,
          });
          setRoomState(res.state);
          setMode('multiplayer');
        } else {
          setLobbyError(res?.error || 'Could not join table.');
        }
      },
    );
  };

  if (mode === 'lobby') {
    return (
      <Lobby
        connected={connected}
        initialRoomCode={initialRoomCode}
        busy={lobbyBusy}
        error={lobbyError}
        onCreateRoom={handleCreateRoom}
        onJoinRoom={handleJoinRoom}
        onPlaySolo={() => {
          setSolo(createInitialSoloState(1));
          setMode('solo');
        }}
      />
    );
  }

  // Solo Mode Render
  if (mode === 'solo') {
    return (
      <RummyTable
        mode="solo"
        roundNumber={solo.roundNumber}
        phase={solo.phase}
        turnSubPhase={solo.turnSubPhase}
        isMyTurn={solo.turn === 'player'}
        isHost
        turnDeadline={null}
        statusMessage={solo.statusMessage}
        wildJokerCard={solo.wildJokerCard}
        wildJokerRank={solo.wildJokerRank}
        closedPileCount={solo.closedPile.length}
        openPileCount={solo.openPile.length}
        topOpenCard={solo.openPile[solo.openPile.length - 1] ?? null}
        selfId="solo-player"
        selfGroups={solo.playerGroups}
        selfDrawsCount={solo.playerDrawsCount}
        selfTotalPoints={solo.sessionScores.player}
        selfJustDrewFromOpenId={solo.justDrewFromOpenId}
        selfLastDrawnCardId={solo.lastDrawnCardId}
        opponents={[
          {
            id: 'solo-bot',
            name: 'AI Bot',
            avatar: '🤖',
            isBot: true,
            connected: true,
            status: solo.botStatus,
            cardCount: solo.botHand.length,
            totalSessionPoints: solo.sessionScores.bot,
            isCurrentTurn: solo.turn === 'bot' && solo.phase === 'playing',
          },
        ]}
        roundSummary={solo.roundSummary}
        onUpdateGroups={(nextGroups) =>
          setSolo((prev) => ({ ...prev, playerGroups: nextGroups }))
        }
        onDrawClosed={() => {
          const { card, state } = drawFromClosedPile({
            closedPile: solo.closedPile,
            openPile: solo.openPile,
          });
          setSolo((prev) => ({
            ...prev,
            closedPile: state.closedPile,
            openPile: state.openPile,
            playerGroups: [...prev.playerGroups, [card]],
            turnSubPhase: 'discard',
            playerDrawsCount: prev.playerDrawsCount + 1,
            justDrewFromOpenId: null,
            lastDrawnCardId: card.id,
            statusMessage:
              'Select 1 card to Discard (or group cards and Declare).',
          }));
        }}
        onDrawOpen={() => {
          if (solo.openPile.length === 0) return;
          const { card, state } = drawFromOpenPile({
            closedPile: solo.closedPile,
            openPile: solo.openPile,
          });
          setSolo((prev) => ({
            ...prev,
            closedPile: state.closedPile,
            openPile: state.openPile,
            playerGroups: [...prev.playerGroups, [card]],
            turnSubPhase: 'discard',
            playerDrawsCount: prev.playerDrawsCount + 1,
            justDrewFromOpenId: card.id,
            lastDrawnCardId: card.id,
            statusMessage:
              'Picked from Open Pile. Select a different card to Discard or Declare!',
          }));
        }}
        onDiscard={(cardId) => {
          const all = solo.playerGroups.flat();
          const cardObj = all.find((c) => c.id === cardId);
          if (!cardObj) return;
          const remaining = solo.playerGroups
            .map((g) => g.filter((c) => c.id !== cardId))
            .filter((g) => g.length > 0);
          const nextPiles = discardToOpenPile(
            { closedPile: solo.closedPile, openPile: solo.openPile },
            cardObj,
          );
          setSolo((prev) => ({
            ...prev,
            closedPile: nextPiles.closedPile,
            openPile: nextPiles.openPile,
            playerGroups: remaining,
            turn: 'bot',
            turnSubPhase: 'draw',
            justDrewFromOpenId: null,
            lastDrawnCardId: null,
            botStatus: 'Thinking…',
            statusMessage: 'Bot is thinking…',
          }));
        }}
        onDeclare={(finishCardId) => {
          const all = solo.playerGroups.flat();
          if (all.length !== HAND_SIZE + 1) return;
          const finishCard = all.find((c) => c.id === finishCardId);
          if (!finishCard) return;

          const declaredGroups = solo.playerGroups
            .map((g) => g.filter((c) => c.id !== finishCardId))
            .filter((g) => g.length > 0);
          const nextPiles = discardToOpenPile(
            { closedPile: solo.closedPile, openPile: solo.openPile },
            finishCard,
          );
          const check = validateHand(declaredGroups, solo.wildJokerRank);
          const botOpt = optimizeHandGroups(solo.botHand, solo.wildJokerRank);

          if (check.isValid) {
            const botPenalty = calculateHandPenalty(
              botOpt.groups,
              solo.wildJokerRank,
            );
            const nextScores = {
              player: solo.sessionScores.player,
              bot: solo.sessionScores.bot + botPenalty.totalPoints,
            };
            setSolo((prev) => ({
              ...prev,
              closedPile: nextPiles.closedPile,
              openPile: nextPiles.openPile,
              playerGroups: declaredGroups,
              phase: 'round_over',
              lastDrawnCardId: null,
              sessionScores: nextScores,
              statusMessage: `Valid Declaration! Bot scored ${botPenalty.totalPoints} penalty pts.`,
              roundSummary: {
                title: 'You Win the Round!',
                subtitle: 'Valid 13-card declaration with Pure Sequence and 2+ sequences.',
                wildJokerRank: prev.wildJokerRank,
                players: [
                  {
                    id: 'solo-player',
                    label: 'Your Hand',
                    avatar: '👑',
                    groups: declaredGroups,
                    roundPoints: 0,
                    totalSessionPoints: nextScores.player,
                    isWinner: true,
                  },
                  {
                    id: 'solo-bot',
                    label: 'AI Bot Hand',
                    avatar: '🤖',
                    groups: botOpt.groups,
                    roundPoints: botPenalty.totalPoints,
                    totalSessionPoints: nextScores.bot,
                    isWinner: false,
                  },
                ],
              },
            }));
          } else {
            const wrongPts = calculateInvalidDeclarationPenalty();
            const nextScores = {
              player: solo.sessionScores.player + wrongPts,
              bot: solo.sessionScores.bot,
            };
            setSolo((prev) => ({
              ...prev,
              closedPile: nextPiles.closedPile,
              openPile: nextPiles.openPile,
              playerGroups: declaredGroups,
              phase: 'round_over',
              lastDrawnCardId: null,
              sessionScores: nextScores,
              statusMessage: `Invalid Declaration! ${check.errors[0] ?? ''}`,
              roundSummary: {
                title: 'Invalid Declaration',
                subtitle: check.errors[0] ?? 'Wrong Show (-80 pts).',
                wildJokerRank: prev.wildJokerRank,
                players: [
                  {
                    id: 'solo-player',
                    label: 'Your Hand',
                    avatar: '👑',
                    groups: declaredGroups,
                    roundPoints: wrongPts,
                    totalSessionPoints: nextScores.player,
                    isWinner: false,
                    statusText: 'Wrong Show',
                  },
                  {
                    id: 'solo-bot',
                    label: 'AI Bot Hand',
                    avatar: '🤖',
                    groups: botOpt.groups,
                    roundPoints: 0,
                    totalSessionPoints: nextScores.bot,
                    isWinner: true,
                  },
                ],
              },
            }));
          }
        }}
        onDrop={() => {
          const isFirst = solo.playerDrawsCount === 0;
          const pts = calculateDropPenalty(isFirst ? 'first' : 'middle');
          const nextScores = {
            player: solo.sessionScores.player + pts,
            bot: solo.sessionScores.bot,
          };
          const botOpt = optimizeHandGroups(solo.botHand, solo.wildJokerRank);
          setSolo((prev) => ({
            ...prev,
            phase: 'round_over',
            sessionScores: nextScores,
            statusMessage: `${isFirst ? 'First' : 'Middle'} Drop (-${pts} pts).`,
            roundSummary: {
              title: isFirst ? 'First Drop' : 'Middle Drop',
              subtitle: `You dropped out for ${pts} penalty points.`,
              wildJokerRank: prev.wildJokerRank,
              players: [
                {
                  id: 'solo-player',
                  label: 'Your Hand',
                  avatar: '👑',
                  groups: prev.playerGroups,
                  roundPoints: pts,
                  totalSessionPoints: nextScores.player,
                  isWinner: false,
                  statusText: isFirst ? 'First Drop' : 'Middle Drop',
                },
                {
                  id: 'solo-bot',
                  label: 'AI Bot Hand',
                  avatar: '🤖',
                  groups: botOpt.groups,
                  roundPoints: 0,
                  totalSessionPoints: nextScores.bot,
                  isWinner: true,
                },
              ],
            },
          }));
        }}
        onNextRound={() =>
          setSolo((prev) =>
            createInitialSoloState(prev.roundNumber + 1, prev.sessionScores),
          )
        }
        onResetMatch={() => setSolo(createInitialSoloState(1))}
        onLeaveTable={() => setMode('lobby')}
      />
    );
  }

  // Multiplayer Mode Render
  if (!roomState) {
    return null;
  }

  const selfPlayer = roomState.players.find((p) => p.id === roomState.selfId);
  const opponents = roomState.players
    .filter((p) => p.id !== roomState.selfId)
    .map((p) => ({
      id: p.id,
      name: p.name,
      avatar: p.avatar,
      isBot: p.isBot,
      connected: p.connected,
      status: p.status,
      cardCount: p.cardCount,
      totalSessionPoints: p.totalSessionPoints,
      isCurrentTurn:
        roomState.phase === 'playing' &&
        roomState.currentTurnPlayerId === p.id,
    }));

  const roundSummary: RoundEndSummary | null = roomState.roundSummary
    ? {
        title: roomState.roundSummary.title,
        subtitle: roomState.roundSummary.subtitle,
        wildJokerRank: roomState.roundSummary.wildJokerRank,
        players: roomState.roundSummary.players.map((p) => ({
          id: p.id,
          label: p.id === roomState.selfId ? `${p.name} (You)` : p.name,
          avatar: p.avatar,
          groups: p.groups,
          roundPoints: p.roundPoints,
          totalSessionPoints: p.totalSessionPoints,
          isWinner: p.isWinner,
          statusText:
            p.status === 'dropped'
              ? 'Dropped'
              : p.status === 'wrong_show'
                ? 'Wrong Show'
                : undefined,
        })),
      }
    : null;

  return (
    <>
      <RummyTable
        mode="multiplayer"
        roomCode={roomState.roomCode}
        roundNumber={roomState.roundNumber}
        phase={roomState.phase}
        turnSubPhase={roomState.turnSubPhase}
        isMyTurn={
          roomState.phase === 'playing' &&
          roomState.currentTurnPlayerId === roomState.selfId &&
          selfPlayer?.status === 'active'
        }
        isHost={Boolean(selfPlayer?.isHost)}
        turnDeadline={roomState.turnDeadline}
        statusMessage={roomState.statusMessage}
        wildJokerCard={roomState.wildJokerCard}
        wildJokerRank={roomState.wildJokerRank}
        closedPileCount={roomState.closedPileCount}
        openPileCount={roomState.openPileCount}
        topOpenCard={roomState.topOpenCard}
        selfId={roomState.selfId}
        selfGroups={roomState.selfGroups}
        selfDrawsCount={selfPlayer?.drawsCount ?? 0}
        selfTotalPoints={selfPlayer?.totalSessionPoints ?? 0}
        selfJustDrewFromOpenId={roomState.selfJustDrewFromOpenId}
        selfLastDrawnCardId={roomState.selfLastDrawnCardId}
        opponents={opponents}
        roundSummary={roundSummary}
        onUpdateGroups={(nextGroups) => {
          setRoomState((prev) =>
            prev ? { ...prev, selfGroups: nextGroups } : prev,
          );
          socket.emit('game:syncGroups', {
            groups: nextGroups.map((g) => g.map((c) => c.id)),
          });
        }}
        onDrawClosed={() => socket.emit('game:drawClosed')}
        onDrawOpen={() => socket.emit('game:drawOpen')}
        onDiscard={(cardId) => socket.emit('game:discard', { cardId })}
        onDeclare={(finishCardId) => {
          const remaining = roomState.selfGroups
            .map((g) => g.filter((c) => c.id !== finishCardId))
            .filter((g) => g.length > 0)
            .map((g) => g.map((c) => c.id));
          socket.emit('game:declare', {
            finishCardId,
            groups: remaining,
          });
        }}
        onDrop={() => socket.emit('game:drop')}
        onNextRound={() => socket.emit('game:start')}
        onResetMatch={() => socket.emit('game:resetMatch')}
        onLeaveTable={() => {
          socket.emit('room:leave');
          clearTabSession();
          setRoomState(null);
          setMode('lobby');
        }}
        onAddBot={() => socket.emit('game:addBot')}
        onRemoveBot={() => socket.emit('game:removeBot')}
        onStartGame={() => socket.emit('game:start')}
        onOpenInvite={() => setShowInvite(true)}
      />

      {showInvite && (
        <InviteModal
          roomCode={roomState.roomCode}
          onClose={() => setShowInvite(false)}
        />
      )}
    </>
  );
}

export default App;
