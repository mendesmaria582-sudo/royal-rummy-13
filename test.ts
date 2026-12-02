import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  decideBotDiscardOrDeclare,
  decideBotDraw,
  optimizeHandGroups,
} from './bot.ts';
import {
  createDoubleDeck,
  dealGame,
  discardToOpenPile,
  drawFromClosedPile,
  drawFromOpenPile,
  isAnyJoker,
  selectWildCardJoker,
  shuffleDeck,
} from './deck.ts';
import {
  calculateDropPenalty,
  calculateHandPenalty,
  calculateInvalidDeclarationPenalty,
  calculateRoundScore,
  getCardPoints,
} from './scorer.ts';
import {
  DOUBLE_DECK_SIZE,
  HAND_SIZE,
  type Card,
  type Rank,
  type Suit,
} from './types.ts';
import {
  isImpureSequence,
  isPureSequence,
  isValidSet,
  validateHand,
  validateMeld,
} from './validator.ts';

function card(
  suit: Suit,
  rank: Rank,
  deckIndex: 1 | 2 = 1,
): Card {
  return {
    id: `d${deckIndex}-${suit}-${rank}`,
    deckIndex,
    suit,
    rank,
    isPrintedJoker: false,
  };
}

function printedJoker(deckIndex: 1 | 2 = 1): Card {
  return {
    id: `d${deckIndex}-JOKER`,
    deckIndex,
    suit: null,
    rank: 'JOKER',
    isPrintedJoker: true,
  };
}

function makeSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

describe('deck.ts', () => {
  it('creates a 106-card double deck with 104 standard cards and 2 Printed Jokers', () => {
    const deck = createDoubleDeck();
    assert.equal(deck.length, DOUBLE_DECK_SIZE);

    const uniqueIds = new Set(deck.map((c) => c.id));
    assert.equal(uniqueIds.size, DOUBLE_DECK_SIZE);

    const printedJokers = deck.filter((c) => c.isPrintedJoker);
    assert.equal(printedJokers.length, 2);

    const standardCards = deck.filter((c) => !c.isPrintedJoker);
    assert.equal(standardCards.length, 104);
  });

  it('shuffles without mutation using Fisher-Yates', () => {
    const original = createDoubleDeck();
    const snapshotIds = original.map((c) => c.id);
    const shuffled = shuffleDeck(original, makeSeededRng(42));

    assert.deepEqual(
      original.map((c) => c.id),
      snapshotIds,
    );
    assert.equal(shuffled.length, DOUBLE_DECK_SIZE);
    assert.notDeepEqual(
      shuffled.map((c) => c.id),
      snapshotIds,
    );
    assert.deepEqual(
      new Set(shuffled.map((c) => c.id)),
      new Set(snapshotIds),
    );
  });

  it('selects a Wild Card Joker and defaults Printed Joker cut to Ace', () => {
    const custom = [card('hearts', '9'), printedJoker(1), card('spades', 'K')];

    const normalPick = selectWildCardJoker(custom, () => 0.0);
    assert.equal(normalPick.wildJokerCard.rank, '9');
    assert.equal(normalPick.wildJokerRank, '9');
    assert.equal(normalPick.remainingCards.length, 2);

    const jokerPick = selectWildCardJoker(custom, () => 0.5);
    assert.equal(jokerPick.wildJokerCard.isPrintedJoker, true);
    assert.equal(jokerPick.wildJokerRank, 'A');
    assert.equal(jokerPick.remainingCards.length, 2);
  });

  it('deals 13 cards per player and initializes Open & Closed piles with full 106-card conservation', () => {
    for (const playerCount of [2, 4, 6]) {
      const game = dealGame(playerCount, makeSeededRng(100 + playerCount));
      assert.equal(game.hands.length, playerCount);
      for (const hand of game.hands) {
        assert.equal(hand.length, HAND_SIZE);
      }
      assert.equal(game.openPile.length, 1);

      const expectedClosedCount =
        DOUBLE_DECK_SIZE - playerCount * HAND_SIZE - 1 - 1;
      assert.equal(game.closedPile.length, expectedClosedCount);

      const allCards = [
        ...game.hands.flat(),
        game.wildJokerCard,
        ...game.openPile,
        ...game.closedPile,
      ];
      assert.equal(allCards.length, DOUBLE_DECK_SIZE);
      assert.equal(new Set(allCards.map((c) => c.id)).size, DOUBLE_DECK_SIZE);
    }

    assert.throws(() => dealGame(1), /Invalid player count/);
    assert.throws(() => dealGame(7), /Invalid player count/);
  });

  it('supports drawing from closed/open piles and recycles open pile when closed pile empties', () => {
    const c1 = card('spades', '2');
    const c2 = card('hearts', '3');
    const c3 = card('diamonds', '4');
    const c4 = card('clubs', '5');

    let state = {
      closedPile: [c1],
      openPile: [c2, c3],
    };

    const firstDraw = drawFromClosedPile(state);
    assert.equal(firstDraw.card.id, c1.id);
    assert.equal(firstDraw.state.closedPile.length, 0);

    // Next draw from empty closed pile recycles c2 while keeping top open card c3
    const recycledDraw = drawFromClosedPile(firstDraw.state, makeSeededRng(7));
    assert.equal(recycledDraw.card.id, c2.id);
    assert.deepEqual(
      recycledDraw.state.openPile.map((c) => c.id),
      [c3.id],
    );

    const openDraw = drawFromOpenPile(recycledDraw.state);
    assert.equal(openDraw.card.id, c3.id);
    assert.equal(openDraw.state.openPile.length, 0);

    const afterDiscard = discardToOpenPile(openDraw.state, c4);
    assert.deepEqual(
      afterDiscard.openPile.map((c) => c.id),
      [c4.id],
    );
  });
});

describe('validator.ts - Pure Sequences', () => {
  it('accepts standard, Ace-low, and Ace-high pure sequences regardless of card order', () => {
    assert.equal(
      isPureSequence([card('hearts', '6'), card('hearts', '4'), card('hearts', '5')]),
      true,
    );
    assert.equal(
      isPureSequence([card('spades', 'A'), card('spades', '2'), card('spades', '3')]),
      true,
    );
    assert.equal(
      isPureSequence([card('diamonds', 'Q'), card('diamonds', 'K'), card('diamonds', 'A')]),
      true,
    );
  });

  it('rejects K-A-2 wrap-around and duplicate ranks in a pure sequence', () => {
    assert.equal(
      isPureSequence([card('spades', 'K'), card('spades', 'A'), card('spades', '2')]),
      false,
    );
    assert.equal(
      isPureSequence([
        card('clubs', '4', 1),
        card('clubs', '4', 2),
        card('clubs', '5', 1),
      ]),
      false,
    );
  });

  it('recognizes natural Wild Joker placement inside a Pure Sequence', () => {
    const wildRank: Rank = '7';
    // 7♥ placed naturally between 6♥ and 8♥ is a PURE sequence
    const naturalWildSeq = [
      card('hearts', '6'),
      card('hearts', '7'),
      card('hearts', '8'),
    ];
    const result = validateMeld(naturalWildSeq, wildRank);
    assert.equal(result.isValid, true);
    assert.equal(result.type, 'PURE_SEQUENCE');

    // 7♠ (wrong suit) between 6♥ and 8♥ is an IMPURE sequence, not pure
    const substitutedWildSeq = [
      card('hearts', '6'),
      card('spades', '7'),
      card('hearts', '8'),
    ];
    const subResult = validateMeld(substitutedWildSeq, wildRank);
    assert.equal(subResult.isValid, true);
    assert.equal(subResult.type, 'IMPURE_SEQUENCE');
  });

  it('never treats a Printed Joker sequence as a Pure Sequence', () => {
    const cards = [card('clubs', '5'), printedJoker(1), card('clubs', '7')];
    assert.equal(isPureSequence(cards), false);
    assert.equal(validateMeld(cards, '2').type, 'IMPURE_SEQUENCE');
  });
});

describe('validator.ts - Wild Joker Substitution & Impure Sequences', () => {
  it('validates impure sequences with Printed Jokers and Wild Card Jokers', () => {
    const wildRank: Rank = '7';

    assert.equal(
      isImpureSequence(
        [card('diamonds', '9'), card('spades', '7'), card('diamonds', 'J')],
        wildRank,
      ),
      true,
    );
    assert.equal(
      isImpureSequence(
        [card('spades', 'Q'), printedJoker(1), card('spades', 'A')],
        wildRank,
      ),
      true,
    );
    assert.equal(
      isImpureSequence(
        [
          card('hearts', '6'),
          card('hearts', '7'),
          card('spades', '7'),
          card('hearts', '9'),
        ],
        wildRank,
      ),
      true,
    );
  });

  it('rejects impure sequences with insufficient jokers, wrap-around, mixed suits, or duplicate naturals', () => {
    const wildRank: Rank = '7';

    // Gap between 5 and 8 requires 6 and 7 (2 cards), but only one 7♥ is present
    assert.equal(
      isImpureSequence(
        [card('hearts', '5'), card('hearts', '7'), card('hearts', '8')],
        wildRank,
      ),
      false,
    );
    // K-A-2 wrap-around with joker is invalid
    assert.equal(
      isImpureSequence(
        [card('spades', 'K'), card('spades', '2'), printedJoker(1)],
        wildRank,
      ),
      false,
    );
    // Mixed natural suits
    assert.equal(
      isImpureSequence(
        [card('hearts', '5'), printedJoker(1), card('spades', '7')],
        '2',
      ),
      false,
    );
    // Duplicate natural card in same suit
    assert.equal(
      isImpureSequence(
        [card('hearts', '5', 1), card('hearts', '5', 2), printedJoker(1)],
        wildRank,
      ),
      false,
    );
  });
});

describe('validator.ts - Sets & Duplicate Suit Prevention', () => {
  it('accepts valid 3-card and 4-card sets including wild jokers', () => {
    const wildRank: Rank = '7';

    assert.equal(
      isValidSet(
        [card('spades', '9'), card('hearts', '9'), card('diamonds', '9')],
        wildRank,
      ),
      true,
    );
    assert.equal(
      isValidSet(
        [
          card('spades', 'K'),
          card('hearts', 'K'),
          card('diamonds', 'K'),
          card('clubs', 'K'),
        ],
        wildRank,
      ),
      true,
    );
    // 7♠ is a wild joker substituting for K♦/K♣; K♠ + 7♠ does NOT duplicate K's suit
    assert.equal(
      isValidSet(
        [card('spades', 'K'), card('hearts', 'K'), card('spades', '7')],
        wildRank,
      ),
      true,
    );
  });

  it('rejects duplicate suits in a set from two decks and rejects 5-card sets', () => {
    const wildRank: Rank = '7';

    // Duplicate spades King from deck 1 and deck 2
    const dupSet = [
      card('spades', 'K', 1),
      card('spades', 'K', 2),
      card('hearts', 'K', 1),
    ];
    assert.equal(isValidSet(dupSet, wildRank), false);
    const dupResult = validateMeld(dupSet, wildRank);
    assert.equal(dupResult.isValid, false);
    assert.match(dupResult.reason ?? '', /duplicate suit/i);

    // Duplicate suit even with a Printed Joker
    assert.equal(
      isValidSet(
        [card('diamonds', 'Q', 1), card('diamonds', 'Q', 2), printedJoker(1)],
        wildRank,
      ),
      false,
    );

    // 5-card set is invalid (max 4 suits)
    assert.equal(
      isValidSet(
        [
          card('spades', 'K'),
          card('hearts', 'K'),
          card('diamonds', 'K'),
          card('clubs', 'K'),
          printedJoker(1),
        ],
        wildRank,
      ),
      false,
    );
  });
});

describe('validator.ts - Full 13-Card Declarations', () => {
  it('validates a complete 13-card declaration with natural wild joker in Pure Sequence', () => {
    const wildRank: Rank = '7';
    const hand: Card[][] = [
      // Pure Sequence (4 cards, contains natural 7♥)
      [
        card('hearts', '5'),
        card('hearts', '6'),
        card('hearts', '7'),
        card('hearts', '8'),
      ],
      // Impure Sequence (3 cards, uses 7♠ as wild)
      [card('clubs', 'J'), card('spades', '7'), card('clubs', 'K')],
      // Set 1 (3 cards)
      [card('spades', 'A'), card('hearts', 'A'), card('diamonds', 'A')],
      // Set 2 (3 cards with Printed Joker)
      [card('spades', '4'), card('clubs', '4'), printedJoker(1)],
    ];

    const result = validateHand(hand, wildRank);
    assert.equal(result.isValid, true);
    assert.equal(result.pureSequenceCount, 1);
    assert.equal(result.totalSequenceCount, 2);
    assert.equal(result.setCount, 2);
    assert.deepEqual(result.errors, []);
  });

  it('handles an ambiguous 1-natural + 2-joker meld as the required 2nd sequence', () => {
    const wildRank: Rank = '7';
    const hand: Card[][] = [
      // Pure Sequence (4 cards)
      [
        card('diamonds', 'A'),
        card('diamonds', '2'),
        card('diamonds', '3'),
        card('diamonds', '4'),
      ],
      // Ambiguous meld: valid as both IMPURE_SEQUENCE and SET
      [card('spades', 'K'), printedJoker(1), card('hearts', '7')],
      // Set 1
      [card('spades', '9'), card('hearts', '9'), card('clubs', '9')],
      // Set 2
      [card('spades', '5'), card('hearts', '5'), card('diamonds', '5')],
    ];

    const result = validateHand(hand, wildRank);
    assert.equal(result.isValid, true);
    assert.equal(result.pureSequenceCount, 1);
    assert.equal(result.totalSequenceCount, 2);
  });

  it('validates a 13-card hand with 2 Pure Sequences + 2 Sets and a full 13-card Pure Sequence', () => {
    const twoPureHand: Card[][] = [
      [card('hearts', 'A'), card('hearts', '2'), card('hearts', '3')],
      [card('spades', 'Q'), card('spades', 'K'), card('spades', 'A')],
      [card('spades', '8'), card('hearts', '8'), card('diamonds', '8')],
      [card('spades', '6'), card('hearts', '6'), card('diamonds', '6'), card('clubs', '6')],
    ];
    const res = validateHand(twoPureHand, '7');
    assert.equal(res.isValid, true);
    assert.equal(res.pureSequenceCount, 2);
    assert.equal(res.impureSequenceCount, 0);
    assert.equal(res.setCount, 2);

    const thirteenCardSeq = [
      card('clubs', 'A'),
      card('clubs', '2'),
      card('clubs', '3'),
      card('clubs', '4'),
      card('clubs', '5'),
      card('clubs', '6'),
      card('clubs', '7'),
      card('clubs', '8'),
      card('clubs', '9'),
      card('clubs', '10'),
      card('clubs', 'J'),
      card('clubs', 'Q'),
      card('clubs', 'K'),
    ];
    assert.equal(isPureSequence(thirteenCardSeq), true);
    assert.equal(isImpureSequence([...thirteenCardSeq, printedJoker(1)], '7'), false);
  });

  it('rejects invalid declarations (no pure sequence, <2 sequences, duplicate suit set, wrong card count, duplicate ID)', () => {
    const wildRank: Rank = '7';

    // 1) No Pure Sequence (2 Impure Sequences + 2 Sets)
    const noPureHand: Card[][] = [
      [card('hearts', '5'), printedJoker(1), card('hearts', '7'), card('hearts', '8')],
      [card('clubs', 'J'), card('spades', '7'), card('clubs', 'K')],
      [card('spades', 'A'), card('hearts', 'A'), card('diamonds', 'A')],
      [card('spades', '4'), card('clubs', '4'), printedJoker(2)],
    ];
    const noPureResult = validateHand(noPureHand, wildRank);
    assert.equal(noPureResult.isValid, false);
    assert.ok(noPureResult.errors.some((e) => /Pure Sequence/i.test(e)));

    // 2) Only 1 Sequence (1 Pure Sequence + 3 Sets)
    const oneSeqHand: Card[][] = [
      [
        card('hearts', '5'),
        card('hearts', '6'),
        card('hearts', '7'),
        card('hearts', '8'),
      ],
      [card('spades', 'A'), card('hearts', 'A'), card('diamonds', 'A')],
      [card('spades', '9'), card('hearts', '9'), card('clubs', '9')],
      [card('spades', '4'), card('clubs', '4'), printedJoker(1)],
    ];
    const oneSeqResult = validateHand(oneSeqHand, wildRank);
    assert.equal(oneSeqResult.isValid, false);
    assert.ok(oneSeqResult.errors.some((e) => /at least 2 sequences/i.test(e)));

    // 3) Duplicate suit in a set
    const dupSuitHand: Card[][] = [
      [
        card('hearts', '5'),
        card('hearts', '6'),
        card('hearts', '7'),
        card('hearts', '8'),
      ],
      [card('clubs', 'J'), card('spades', '7'), card('clubs', 'K')],
      [card('spades', 'A', 1), card('spades', 'A', 2), card('diamonds', 'A', 1)],
      [card('spades', '4'), card('clubs', '4'), printedJoker(1)],
    ];
    assert.equal(validateHand(dupSuitHand, wildRank).isValid, false);

    // 4) Wrong total card count (12 cards)
    assert.equal(validateHand(oneSeqHand.slice(0, 3), wildRank).isValid, false);

    // 5) Duplicate card ID across groups
    const reusedCard = card('hearts', '5', 1);
    const dupIdHand: Card[][] = [
      [reusedCard, card('hearts', '6'), card('hearts', '7'), card('hearts', '8')],
      [card('clubs', 'J'), card('spades', '7'), card('clubs', 'K')],
      [reusedCard, card('spades', '5'), card('diamonds', '5')],
      [card('spades', '4'), card('clubs', '4'), printedJoker(1)],
    ];
    const dupIdResult = validateHand(dupIdHand, wildRank);
    assert.equal(dupIdResult.isValid, false);
    assert.ok(dupIdResult.errors.some((e) => /Duplicate card ID/i.test(e)));
  });
});

describe('scorer.ts', () => {
  it('scores individual cards properly (0 for Jokers, 10 for A/K/Q/J, face value for 2-10)', () => {
    assert.equal(getCardPoints(printedJoker(1), '7'), 0);
    assert.equal(getCardPoints(card('spades', '7'), '7'), 0);
    assert.equal(getCardPoints(card('spades', 'A'), '7'), 10);
    assert.equal(getCardPoints(card('hearts', 'K'), '7'), 10);
    assert.equal(getCardPoints(card('diamonds', 'Q'), '7'), 10);
    assert.equal(getCardPoints(card('clubs', 'J'), '7'), 10);
    assert.equal(getCardPoints(card('clubs', '10'), '7'), 10);
    assert.equal(getCardPoints(card('clubs', '2'), '7'), 2);
    // When Ace is Wild Joker, Aces score 0 points
    assert.equal(getCardPoints(card('spades', 'A'), 'A'), 0);
    assert.equal(isAnyJoker(card('spades', 'A'), 'A'), true);
  });

  it('ignores valid melds ONLY when at least one Pure Sequence exists', () => {
    const wildRank: Rank = '7';

    // Has 1 Pure Sequence + 1 Valid Set + 6 deadwood cards (including 1 Wild Joker)
    const handWithPure: Card[][] = [
      [card('hearts', '2'), card('hearts', '3'), card('hearts', '4')], // Pure (ignored)
      [card('spades', '9'), card('hearts', '9'), card('clubs', '9')], // Set (ignored)
      [
        card('diamonds', 'A'), // 10
        card('clubs', 'K'), // 10
        card('spades', '5'), // 5
        card('diamonds', '7'), // 0 (Wild Joker)
        printedJoker(1), // 0 (Printed Joker)
        card('hearts', '8'), // 8
        card('clubs', '2'), // 2
      ],
    ];

    const withPureScore = calculateHandPenalty(handWithPure, wildRank);
    assert.equal(withPureScore.hasPureSequence, true);
    assert.equal(withPureScore.ignoredGroups.length, 2);
    assert.equal(withPureScore.rawPoints, 35);
    assert.equal(withPureScore.totalPoints, 35);
    assert.equal(withPureScore.capped, false);

    // Replace Pure Sequence with an Impure Sequence -> NO Pure Sequence exists!
    // Now BOTH the Impure Sequence and the Valid Set must be counted!
    const handWithoutPure: Card[][] = [
      [card('hearts', '2'), printedJoker(2), card('hearts', '4')], // Impure (2 + 0 + 4 = 6)
      [card('spades', '9'), card('hearts', '9'), card('clubs', '9')], // Set (27)
      [
        card('diamonds', 'A'), // 10
        card('clubs', 'K'), // 10
        card('spades', '5'), // 5
        card('diamonds', '7'), // 0
        printedJoker(1), // 0
        card('hearts', '8'), // 8
        card('clubs', '2'), // 2
      ],
    ];

    const withoutPureScore = calculateHandPenalty(handWithoutPure, wildRank);
    assert.equal(withoutPureScore.hasPureSequence, false);
    assert.equal(withoutPureScore.ignoredGroups.length, 0);
    assert.equal(withoutPureScore.rawPoints, 68);
    assert.equal(withoutPureScore.totalPoints, 68);
    assert.equal(withoutPureScore.capped, false);
  });

  it('caps losing hand penalty points at 80', () => {
    const highDeadwoodHand: Card[][] = [
      [
        card('spades', 'A', 1),
        card('spades', 'A', 2),
        card('hearts', 'A', 1),
        card('diamonds', 'K', 1),
        card('clubs', 'K', 1),
        card('spades', 'Q', 1),
        card('hearts', 'Q', 1),
        card('diamonds', 'J', 1),
        card('clubs', 'J', 1),
        card('spades', '10', 1),
        card('hearts', '9', 1),
        card('diamonds', '8', 1),
        card('clubs', '6', 1),
      ],
    ];

    const result = calculateHandPenalty(highDeadwoodHand, '2');
    assert.equal(result.rawPoints, 123);
    assert.equal(result.totalPoints, 80);
    assert.equal(result.capped, true);
  });

  it('scores First Drop (20 pts), Middle Drop (40 pts), Invalid Declaration (80 pts), and Winner (0 pts)', () => {
    assert.equal(calculateDropPenalty('first'), 20);
    assert.equal(calculateDropPenalty('middle'), 40);
    assert.equal(calculateInvalidDeclarationPenalty(), 80);

    assert.equal(calculateRoundScore({ status: 'winner' }), 0);
    assert.equal(calculateRoundScore({ status: 'first_drop' }), 20);
    assert.equal(calculateRoundScore({ status: 'middle_drop' }), 40);
    assert.equal(calculateRoundScore({ status: 'invalid_declaration' }), 80);
  });

  it('counts all cards (no ignored melds) when a losing hand has only Impure Sequences and Sets, and rejects invalid hand counts', () => {
    const wildRank: Rank = '7';
    const noPureMeldsHand: Card[][] = [
      [card('hearts', '5'), printedJoker(1), card('hearts', '7'), card('hearts', '8')], // 5 + 0 + 0 + 8 = 13
      [card('clubs', 'J'), card('spades', '7'), card('clubs', 'K')], // 10 + 0 + 10 = 20
      [card('spades', 'A'), card('hearts', 'A'), card('diamonds', 'A')], // 30
      [card('spades', '4'), card('clubs', '4'), printedJoker(2)], // 8
    ];

    const result = calculateHandPenalty(noPureMeldsHand, wildRank);
    assert.equal(result.hasPureSequence, false);
    assert.equal(result.ignoredGroups.length, 0);
    assert.equal(result.rawPoints, 71);
    assert.equal(result.totalPoints, 71);

    assert.throws(
      () => calculateHandPenalty(noPureMeldsHand.slice(0, 3), wildRank),
      /exactly 13 cards/,
    );
  });
});

describe('bot.ts - AI Opponent', () => {
  it('draws from Open Pile when top card completes a sequence or set, else draws from Closed Pile', () => {
    const wildRank: Rank = '7';
    const botHand13: Card[] = [
      // Pure Sequence
      card('hearts', '2'),
      card('hearts', '3'),
      card('hearts', '4'),
      // Partial sequence missing 6♠
      card('spades', '5'),
      card('spades', '7'), // wild joker
      // Set of 9s
      card('spades', '9'),
      card('hearts', '9'),
      card('clubs', '9'),
      // Ungrouped cards (including K♦, K♣ waiting for K♠/K♥)
      card('diamonds', 'K'),
      card('clubs', 'K'),
      card('clubs', '6'),
      card('diamonds', '4'),
      card('spades', '10'),
    ];

    // 6♠ completes an impure/pure sequence or K♥ completes a Set of Ks -> draw Open!
    assert.equal(
      decideBotDraw(botHand13, card('hearts', 'K', 2), wildRank),
      'open',
    );
    assert.equal(
      decideBotDraw(botHand13, card('spades', '6', 2), wildRank),
      'open',
    );

    // 2♣ does not complete any sequence or set -> draw Closed!
    assert.equal(
      decideBotDraw(botHand13, card('clubs', '2', 2), wildRank),
      'closed',
    );
  });

  it('discards its highest-point ungrouped card when not ready to declare', () => {
    const wildRank: Rank = '7';
    const botHand14: Card[] = [
      // Pure Sequence (3)
      card('hearts', '2'),
      card('hearts', '3'),
      card('hearts', '4'),
      // Impure Sequence (3)
      card('clubs', '8'),
      card('clubs', '9'),
      card('spades', '7'), // wild
      // Set (3)
      card('spades', '5'),
      card('hearts', '5'),
      card('diamonds', '5'),
      // 5 ungrouped cards: Q♦ (10 pts) is highest
      card('diamonds', 'Q'),
      card('clubs', '6'),
      card('spades', '3'),
      card('diamonds', '2'),
      card('hearts', '6'),
    ];

    const action = decideBotDiscardOrDeclare(botHand14, wildRank);
    assert.equal(action.action, 'discard');
    assert.equal(action.discardCard.rank, 'Q');
    assert.equal(action.discardCard.suit, 'diamonds');
  });

  it('declares automatically when holding 14 cards that yield a valid 13-card hand', () => {
    const wildRank: Rank = '7';
    const botHand14: Card[] = [
      // Pure Sequence (4)
      card('hearts', '5'),
      card('hearts', '6'),
      card('hearts', '7'),
      card('hearts', '8'),
      // Impure Sequence (3)
      card('clubs', 'J'),
      card('spades', '7'),
      card('clubs', 'K'),
      // Set 1 (3)
      card('spades', 'A'),
      card('hearts', 'A'),
      card('diamonds', 'A'),
      // Set 2 (3)
      card('spades', '4'),
      card('clubs', '4'),
      printedJoker(1),
      // 14th card to discard
      card('diamonds', '10'),
    ];

    const action = decideBotDiscardOrDeclare(botHand14, wildRank);
    assert.equal(action.action, 'declare');
    assert.equal(action.discardCard.id, card('diamonds', '10').id);
    if (action.action === 'declare') {
      assert.equal(validateHand(action.declaredGroups, wildRank).isValid, true);
    }
  });

  it('optimizes hand grouping cleanly into melds and deadwood', () => {
    const wildRank: Rank = '7';
    const hand13: Card[] = [
      card('hearts', '4'),
      card('hearts', '5'),
      card('hearts', '6'),
      card('spades', '9'),
      card('hearts', '9'),
      card('clubs', '9'),
      card('diamonds', 'K'),
      card('clubs', '2'),
      card('spades', '3'),
      card('diamonds', '8'),
      card('clubs', '10'),
      card('spades', 'Q'),
      card('hearts', 'J'),
    ];
    const opt = optimizeHandGroups(hand13, wildRank);
    assert.equal(opt.isValidDeclaration, false);
    assert.equal(opt.pureSequenceCount, 1);
    assert.equal(opt.validMelds.length, 2);
    assert.equal(opt.deadwood.length, 7);
  });
});
