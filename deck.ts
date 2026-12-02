import {
  DOUBLE_DECK_SIZE,
  HAND_SIZE,
  RANKS,
  SUITS,
  type Card,
  type DealtGameState,
  type PileState,
  type Rank,
} from './types.ts';

/**
 * Returns true if the card is one of the 2 Printed Jokers.
 */
export function isPrintedJoker(card: Card): boolean {
  return card.isPrintedJoker || card.rank === 'JOKER';
}

/**
 * Returns true if the card matches the round's Wild Card Joker rank (excluding Printed Jokers).
 */
export function isWildCardJoker(card: Card, wildJokerRank: Rank | null): boolean {
  if (wildJokerRank === null || isPrintedJoker(card)) {
    return false;
  }
  return card.rank === wildJokerRank;
}

/**
 * Returns true if the card acts as any kind of Joker (Printed Joker or Wild Card Joker).
 */
export function isAnyJoker(card: Card, wildJokerRank: Rank | null): boolean {
  return isPrintedJoker(card) || isWildCardJoker(card, wildJokerRank);
}

/**
 * Initializes a 106-card Indian Rummy double deck:
 * two standard 52-card decks plus 2 Printed Jokers.
 */
export function createDoubleDeck(): Card[] {
  const deck: Card[] = [];

  for (const deckIndex of [1, 2] as const) {
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push({
          id: `d${deckIndex}-${suit}-${rank}`,
          deckIndex,
          suit,
          rank,
          isPrintedJoker: false,
        });
      }
    }

    deck.push({
      id: `d${deckIndex}-JOKER`,
      deckIndex,
      suit: null,
      rank: 'JOKER',
      isPrintedJoker: true,
    });
  }

  return deck;
}

/**
 * Returns a new array shuffled using an unbiased Fisher-Yates shuffle.
 */
export function shuffleDeck<T>(
  cards: readonly T[],
  rng: () => number = Math.random,
): T[] {
  const result = [...cards];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/**
 * Selects a random Wild Card Joker indicator from the provided cards.
 * Per Indian Rummy rules, if a Printed Joker is selected, Ace ('A') becomes the Wild Joker rank.
 */
export function selectWildCardJoker(
  cards: readonly Card[],
  rng: () => number = Math.random,
): { wildJokerCard: Card; wildJokerRank: Rank; remainingCards: Card[] } {
  if (cards.length === 0) {
    throw new Error('Cannot select a Wild Card Joker from an empty deck.');
  }

  const index = Math.floor(rng() * cards.length);
  const wildJokerCard = cards[index];
  const remainingCards = [
    ...cards.slice(0, index),
    ...cards.slice(index + 1),
  ];

  const wildJokerRank: Rank = isPrintedJoker(wildJokerCard)
    ? 'A'
    : (wildJokerCard.rank as Rank);

  return {
    wildJokerCard,
    wildJokerRank,
    remainingCards,
  };
}

/**
 * Deals 13 cards per player, selects a random Wild Card Joker,
 * and initializes the Open Pile (1 face-up card) and Closed Pile (remaining cards).
 */
export function dealGame(
  playerCount: number,
  rng: () => number = Math.random,
): DealtGameState {
  if (!Number.isInteger(playerCount) || playerCount < 2 || playerCount > 6) {
    throw new Error(
      `Invalid player count (${playerCount}). Indian 13-Card Rummy supports 2 to 6 players.`,
    );
  }

  const deck = shuffleDeck(createDoubleDeck(), rng);
  if (deck.length !== DOUBLE_DECK_SIZE) {
    throw new Error(`Expected ${DOUBLE_DECK_SIZE} cards, got ${deck.length}.`);
  }

  const hands: Card[][] = Array.from({ length: playerCount }, () => []);

  // Deal 13 cards per player in round-robin order.
  let cursor = 0;
  for (let round = 0; round < HAND_SIZE; round++) {
    for (let p = 0; p < playerCount; p++) {
      hands[p].push(deck[cursor++]);
    }
  }

  const undealt = deck.slice(cursor);
  const { wildJokerCard, wildJokerRank, remainingCards } = selectWildCardJoker(
    undealt,
    rng,
  );

  // Top card of remainingCards starts the Open Pile; rest form the Closed Pile.
  const openPile: Card[] = [remainingCards[remainingCards.length - 1]];
  const closedPile: Card[] = remainingCards.slice(0, -1);

  return {
    hands,
    wildJokerCard,
    wildJokerRank,
    openPile,
    closedPile,
  };
}

/**
 * Draws the top card from the Closed Pile.
 * If the Closed Pile is empty, reshuffles all cards from the Open Pile except its top card.
 */
export function drawFromClosedPile(
  state: PileState,
  rng: () => number = Math.random,
): { card: Card; state: PileState } {
  let closedPile = [...state.closedPile];
  let openPile = [...state.openPile];

  if (closedPile.length === 0) {
    if (openPile.length <= 1) {
      throw new Error('Both Closed Pile and recyclable Open Pile are empty.');
    }
    const topOpen = openPile[openPile.length - 1];
    const recyclable = openPile.slice(0, -1);
    closedPile = shuffleDeck(recyclable, rng);
    openPile = [topOpen];
  }

  const card = closedPile.pop()!;
  return {
    card,
    state: {
      closedPile,
      openPile,
    },
  };
}

/**
 * Draws the top face-up card from the Open Pile.
 */
export function drawFromOpenPile(
  state: PileState,
): { card: Card; state: PileState } {
  if (state.openPile.length === 0) {
    throw new Error('Cannot draw from an empty Open Pile.');
  }

  const openPile = [...state.openPile];
  const card = openPile.pop()!;
  return {
    card,
    state: {
      closedPile: [...state.closedPile],
      openPile,
    },
  };
}

/**
 * Discards a card face-up onto the top of the Open Pile.
 */
export function discardToOpenPile(state: PileState, card: Card): PileState {
  return {
    closedPile: [...state.closedPile],
    openPile: [...state.openPile, card],
  };
}
