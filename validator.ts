import { isAnyJoker, isPrintedJoker } from './deck.ts';
import {
  HAND_SIZE,
  type Card,
  type HandValidationResult,
  type MeldType,
  type MeldValidationResult,
  type Rank,
} from './types.ts';

const RANK_NUMERIC_VALUES: Record<Rank, { low: number; high: number }> = {
  A: { low: 1, high: 14 },
  '2': { low: 2, high: 2 },
  '3': { low: 3, high: 3 },
  '4': { low: 4, high: 4 },
  '5': { low: 5, high: 5 },
  '6': { low: 6, high: 6 },
  '7': { low: 7, high: 7 },
  '8': { low: 8, high: 8 },
  '9': { low: 9, high: 9 },
  '10': { low: 10, high: 10 },
  J: { low: 11, high: 11 },
  Q: { low: 12, high: 12 },
  K: { low: 13, high: 13 },
};

function areStrictlyConsecutive(values: number[]): boolean {
  const sorted = [...values].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] !== 1) {
      return false;
    }
  }
  return true;
}

function naturalsFitContiguousWindow(
  naturalRanks: readonly Rank[],
  windowLength: number,
  aceMode: 'low' | 'high',
): boolean {
  const values = naturalRanks.map((rank) => RANK_NUMERIC_VALUES[rank][aceMode]);
  if (new Set(values).size !== values.length) {
    return false;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  return max - min + 1 <= windowLength;
}

/**
 * Checks if a group of cards forms a valid Pure Sequence:
 * - 3 to 13 cards, all of the same suit
 * - No Printed Jokers
 * - Strictly consecutive ranks (A-2-3 or Q-K-A allowed; K-A-2 wrap-around disallowed)
 * - Wild Card Jokers are allowed if placed in their natural suit & consecutive rank.
 */
export function isPureSequence(cards: readonly Card[]): boolean {
  if (cards.length < 3 || cards.length > HAND_SIZE) {
    return false;
  }

  for (const card of cards) {
    if (isPrintedJoker(card) || card.suit === null) {
      return false;
    }
  }

  const targetSuit = cards[0].suit;
  if (!cards.every((card) => card.suit === targetSuit)) {
    return false;
  }

  const lowValues = cards.map((card) => RANK_NUMERIC_VALUES[card.rank as Rank].low);
  const highValues = cards.map((card) => RANK_NUMERIC_VALUES[card.rank as Rank].high);

  return areStrictlyConsecutive(lowValues) || areStrictlyConsecutive(highValues);
}

/**
 * Checks if a group of cards forms a valid Impure Sequence (using Printed or Wild Jokers).
 * Returns false if the group is already a Pure Sequence.
 */
export function isImpureSequence(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): boolean {
  if (cards.length < 3 || cards.length > HAND_SIZE) {
    return false;
  }

  if (isPureSequence(cards)) {
    return false;
  }

  const wilds: Card[] = [];
  const naturals: Card[] = [];

  for (const card of cards) {
    if (isAnyJoker(card, wildJokerRank)) {
      wilds.push(card);
    } else {
      naturals.push(card);
    }
  }

  if (wilds.length === 0) {
    return false;
  }

  if (naturals.length === 0) {
    // Require at least one suited card (e.g. a Wild Card Joker) to anchor a suit.
    return cards.some((card) => card.suit !== null);
  }

  const targetSuit = naturals[0].suit;
  if (targetSuit === null || !naturals.every((card) => card.suit === targetSuit)) {
    return false;
  }

  const naturalRanks = naturals.map((card) => card.rank as Rank);
  return (
    naturalsFitContiguousWindow(naturalRanks, cards.length, 'low') ||
    naturalsFitContiguousWindow(naturalRanks, cards.length, 'high')
  );
}

/**
 * Checks if a group of cards forms a valid Set (3 or 4 cards of the same rank,
 * distinct suits across all non-joker cards, optionally completed with Jokers).
 */
export function isValidSet(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): boolean {
  if (cards.length < 3 || cards.length > 4) {
    return false;
  }

  if (isPureSequence(cards)) {
    return false;
  }

  const naturals = cards.filter((card) => !isAnyJoker(card, wildJokerRank));

  if (naturals.length === 0) {
    return cards.some((card) => card.suit !== null);
  }

  const targetRank = naturals[0].rank;
  const seenSuits = new Set<string>();

  for (const card of naturals) {
    if (card.rank !== targetRank) {
      return false;
    }
    if (card.suit === null || seenSuits.has(card.suit)) {
      return false;
    }
    seenSuits.add(card.suit);
  }

  return true;
}

/**
 * Validates a single meld group and identifies all valid meld interpretations.
 */
export function validateMeld(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): MeldValidationResult {
  const cardList = [...cards];

  if (cardList.length < 3) {
    return {
      isValid: false,
      type: 'INVALID',
      possibleTypes: [],
      cards: cardList,
      reason: `Meld must contain at least 3 cards (received ${cardList.length}).`,
    };
  }

  if (isPureSequence(cardList)) {
    return {
      isValid: true,
      type: 'PURE_SEQUENCE',
      possibleTypes: ['PURE_SEQUENCE'],
      cards: cardList,
    };
  }

  const possibleTypes: Exclude<MeldType, 'INVALID'>[] = [];
  if (isImpureSequence(cardList, wildJokerRank)) {
    possibleTypes.push('IMPURE_SEQUENCE');
  }
  if (isValidSet(cardList, wildJokerRank)) {
    possibleTypes.push('SET');
  }

  if (possibleTypes.length === 0) {
    return {
      isValid: false,
      type: 'INVALID',
      possibleTypes: [],
      cards: cardList,
      reason: buildInvalidMeldReason(cardList, wildJokerRank),
    };
  }

  return {
    isValid: true,
    type: possibleTypes[0],
    possibleTypes,
    cards: cardList,
  };
}

function buildInvalidMeldReason(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): string {
  const naturals = cards.filter((card) => !isAnyJoker(card, wildJokerRank));
  if (naturals.length > 1) {
    const sameRank = naturals.every((card) => card.rank === naturals[0].rank);
    if (sameRank) {
      const suits = naturals.map((card) => card.suit);
      if (new Set(suits).size !== suits.length) {
        return 'Invalid Set: duplicate suit detected across non-joker cards.';
      }
      if (cards.length > 4) {
        return 'Invalid Set: a set cannot exceed 4 cards.';
      }
    }
  }
  return 'Cards do not form a valid Pure Sequence, Impure Sequence, or Set.';
}

/**
 * Validates a full 13-card Indian Rummy declaration grouped into melds.
 * Enforces:
 * - Total of 13 unique cards across all groups
 * - Every group is a valid meld (Pure Sequence, Impure Sequence, or Set)
 * - Minimum 2 sequences
 * - At least 1 Pure Sequence
 */
export function validateHand(
  groups: readonly (readonly Card[])[],
  wildJokerRank: Rank | null,
): HandValidationResult {
  const errors: string[] = [];
  const seenIds = new Set<string>();
  let totalCards = 0;

  for (const group of groups) {
    for (const card of group) {
      totalCards++;
      if (seenIds.has(card.id)) {
        errors.push(`Duplicate card ID detected in hand: ${card.id}.`);
      } else {
        seenIds.add(card.id);
      }
    }
  }

  if (totalCards !== HAND_SIZE) {
    errors.push(`Hand must contain exactly ${HAND_SIZE} cards (received ${totalCards}).`);
  }

  if (groups.length === 0) {
    errors.push('Hand must contain at least one meld group.');
  }

  const melds = groups.map((group) => validateMeld(group, wildJokerRank));

  melds.forEach((meld, index) => {
    if (!meld.isValid) {
      errors.push(`Group ${index + 1} is invalid: ${meld.reason ?? 'Invalid meld.'}`);
    }
  });

  const pureSequenceCount = melds.filter((m) => m.type === 'PURE_SEQUENCE').length;
  const totalSequenceCount = melds.filter(
    (m) =>
      m.possibleTypes.includes('PURE_SEQUENCE') ||
      m.possibleTypes.includes('IMPURE_SEQUENCE'),
  ).length;
  const impureSequenceCount = totalSequenceCount - pureSequenceCount;
  const setCount = melds.filter(
    (m) =>
      m.isValid &&
      !m.possibleTypes.includes('PURE_SEQUENCE') &&
      !m.possibleTypes.includes('IMPURE_SEQUENCE') &&
      m.possibleTypes.includes('SET'),
  ).length;

  if (pureSequenceCount < 1) {
    errors.push('Declaration requires at least 1 Pure Sequence.');
  }

  if (totalSequenceCount < 2) {
    errors.push(
      `Declaration requires at least 2 sequences (found ${totalSequenceCount}).`,
    );
  }

  return {
    isValid: errors.length === 0,
    totalCards,
    pureSequenceCount,
    impureSequenceCount,
    totalSequenceCount,
    setCount,
    melds,
    errors,
  };
}
