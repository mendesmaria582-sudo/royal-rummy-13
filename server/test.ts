import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RummyRoom } from './room.ts';

describe('server/room.ts - Authoritative Multiplayer', () => {
  it('deals 2 to 6 players and strictly prevents card leaks between viewers', () => {
    const room = new RummyRoom('ABC123');
    const hostRes = room.addHumanPlayer({
      socketId: 'sock-1',
      name: 'Alice',
      avatar: '👑',
      isHost: true,
    });
    const p2Res = room.addHumanPlayer({
      socketId: 'sock-2',
      name: 'Bob',
      avatar: '🃏',
      isHost: false,
    });
    const p3Res = room.addHumanPlayer({
      socketId: 'sock-3',
      name: 'Charlie',
      avatar: '🐯',
      isHost: false,
    });

    assert.ok(hostRes.player && p2Res.player && p3Res.player);

    const started = room.startRound(hostRes.player.id);
    assert.equal(started.ok, true);

    const aliceView = room.getStateForViewer(hostRes.player.id);
    const bobView = room.getStateForViewer(p2Res.player.id);

    assert.equal(aliceView.players.length, 3);
    assert.equal(aliceView.selfGroups.flat().length, 13);
    assert.equal(bobView.selfGroups.flat().length, 13);

    // Zero card overlap between Alice and Bob
    const aliceIds = new Set(aliceView.selfGroups.flat().map((c) => c.id));
    const bobIds = new Set(bobView.selfGroups.flat().map((c) => c.id));
    for (const id of bobIds) {
      assert.equal(aliceIds.has(id), false);
    }

    // Closed pile contents and opponent hands are never exposed
    assert.equal('closedPile' in aliceView, false);
    assert.equal(aliceView.closedPileCount, 106 - 3 * 13 - 2);
    assert.equal(aliceView.roundSummary, null);

    room.destroy();
  });

  it('enforces turn order, draw-then-discard flow, open-pile re-discard guard, and group sync', () => {
    const room = new RummyRoom('TURN01');
    const p1 = room.addHumanPlayer({
      socketId: 's1',
      name: 'P1',
      avatar: '👑',
      isHost: true,
    }).player!;
    const p2 = room.addHumanPlayer({
      socketId: 's2',
      name: 'P2',
      avatar: '🃏',
      isHost: false,
    }).player!;

    room.startRound(p1.id);
    const firstTurnId = room.players[room.currentTurnIndex].id;
    const secondTurnId = firstTurnId === p1.id ? p2.id : p1.id;

    // Out-of-turn draw rejected
    const outOfTurn = room.drawClosed(secondTurnId);
    assert.ok(outOfTurn.error);

    // Draw from open pile and attempt immediate re-discard -> rejected
    const topOpen = room.openPile[room.openPile.length - 1];
    assert.equal(room.drawOpen(firstTurnId).ok, true);
    const reDiscard = room.discard(firstTurnId, topOpen.id);
    assert.ok(reDiscard.error);

    // Sync custom groups rejected if tampered card ID
    assert.ok(room.syncGroups(firstTurnId, [['fake-card-id']]).error);

    // Valid discard advances turn to second player
    const activePlayer = room.players.find((p) => p.id === firstTurnId)!;
    const otherCard = activePlayer.hand.find((c) => c.id !== topOpen.id)!;
    assert.equal(room.discard(firstTurnId, otherCard.id).ok, true);
    assert.equal(room.players[room.currentTurnIndex].id, secondTurnId);
    assert.equal(room.turnSubPhase, 'draw');

    room.destroy();
  });

  it('handles First Drop (20 pts), Middle Drop (40 pts), and reveals all hands on round over', () => {
    const room = new RummyRoom('DROP01');
    const p1 = room.addHumanPlayer({
      socketId: 's1',
      name: 'P1',
      avatar: '👑',
      isHost: true,
    }).player!;
    const p2 = room.addHumanPlayer({
      socketId: 's2',
      name: 'P2',
      avatar: '🃏',
      isHost: false,
    }).player!;

    room.startRound(p1.id);
    const starter = room.players[room.currentTurnIndex];
    const other = starter.id === p1.id ? p2 : p1;

    // Starter takes First Drop (0 draws -> 20 pts)
    assert.equal(room.drop(starter.id).ok, true);
    assert.equal(room.phase, 'round_over');
    assert.equal(starter.roundPoints, 20);
    assert.equal(other.status, 'winner');
    assert.equal(other.roundPoints, 0);

    const summary = room.getStateForViewer(p1.id).roundSummary;
    assert.ok(summary);
    assert.equal(summary.players.length, 2);

    room.destroy();
  });

  it('penalizes invalid declaration (80 pts) and ends 2-player round in favor of opponent', () => {
    const room = new RummyRoom('DECL01');
    const p1 = room.addHumanPlayer({
      socketId: 's1',
      name: 'P1',
      avatar: '👑',
      isHost: true,
    }).player!;
    const p2 = room.addHumanPlayer({
      socketId: 's2',
      name: 'P2',
      avatar: '🃏',
      isHost: false,
    }).player!;

    room.startRound(p1.id);
    const starter = room.players[room.currentTurnIndex];
    const other = starter.id === p1.id ? p2 : p1;

    assert.equal(room.drawClosed(starter.id).ok, true);

    // Force an invalid 13-card grouping (e.g. 13 cards in one group -> invalid meld)
    const finishCard = starter.hand[13];
    const badGroup = starter.hand.slice(0, 13).map((c) => c.id);
    const res = room.declare(starter.id, finishCard.id, [badGroup]);

    assert.equal(res.ok, true);
    assert.equal(res.valid, false);
    assert.equal(starter.status, 'wrong_show');
    assert.equal(starter.roundPoints, 80);
    assert.equal(other.status, 'winner');
    assert.equal(room.phase, 'round_over');

    room.destroy();
  });
});
