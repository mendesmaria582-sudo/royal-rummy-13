import { isAnyJoker } from './deck.ts';
import {
  FIRST_DROP_POINTS,
  HAND_SIZE,
  INVALID_DECLARATION_POINTS,
  MAX_PENALTY_POINTS,
  MIDDLE_DROP_POINTS,
  type Card,
  type DropType,
  type HandScoreResult,
  type MeldValidationResult,
  type Rank,
} from './types.ts';
import { validateMeld } from './validator.ts';

const FACE_CARD_RANKS: ReadonlySet<Rank> = new Set(['A', 'K', 'Q', 'J']);

/**
 * Returns the penalty point value of a single card:
 * - 0 points for Printed Jokers and Wild Card Jokers
 * - 10 points for A, K, Q, J (when not acting as Wild Card Joker)
 * - Face value (2-10) for number cards (when not acting as Wild Card Joker)
 */
export function getCardPoints(
  card: Card,
  wildJokerRank: Rank | null,
): number {
  if (isAnyJoker(card, wildJokerRank)) {
    return 0;
  }

  const rank = card.rank as Rank;
  if (FACE_CARD_RANKS.has(rank)) {
    return 10;
  }

  return Number(rank);
}

/**
 * Sums raw (uncapped) penalty points for an array of cards.
 */
export function calculateRawCardPoints(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): number {
  return cards.reduce(
    (sum, card) => sum + getCardPoints(card, wildJokerRank),
    0,
  );
}

/**
 * Returns the fixed penalty points for dropping out of a round:
 * - First Drop: 20 points
 * - Middle Drop: 40 points
 */
export function calculateDropPenalty(dropType: DropType): number {
  return dropType === 'first' ? FIRST_DROP_POINTS : MIDDLE_DROP_POINTS;
}

/**
 * Returns the fixed penalty points for an invalid declaration (Wrong Show): 80 points.
 */
export function calculateInvalidDeclarationPenalty(): number {
  return INVALID_DECLARATION_POINTS;
}

/**
 * Calculates penalty points for a losing 13-card hand grouped into arrays.
 * - Ignores valid melds ONLY if at least one Pure Sequence exists in the hand.
 * - If no Pure Sequence exists, all 13 cards count toward penalty points.
 * - Printed Jokers and Wild Card Jokers always contribute 0 points.
 * - Total penalty is capped at 80 points.
 */
export function calculateHandPenalty(
  groups: readonly (readonly Card[])[],
  wildJokerRank: Rank | null,
): HandScoreResult {
  const seenIds = new Set<string>();
  let totalCards = 0;

  for (const group of groups) {
    for (const card of group) {
      totalCards++;
      if (seenIds.has(card.id)) {
        throw new Error(`Duplicate card ID detected in hand: ${card.id}.`);
      }
      seenIds.add(card.id);
    }
  }

  if (totalCards !== HAND_SIZE) {
    throw new Error(
      `Hand must contain exactly ${HAND_SIZE} cards (received ${totalCards}).`,
    );
  }

  const evaluatedMelds = groups.map((group) =>
    validateMeld(group, wildJokerRank),
  );
  const hasPureSequence = evaluatedMelds.some(
    (meld) => meld.type === 'PURE_SEQUENCE',
  );

  const ignoredGroups: MeldValidationResult[] = [];
  const countedGroups: Card[][] = [];
  const countedCards: Card[] = [];

  for (const meld of evaluatedMelds) {
    if (hasPureSequence && meld.isValid) {
      ignoredGroups.push(meld);
    } else {
      countedGroups.push([...meld.cards]);
      countedCards.push(...meld.cards);
    }
  }

  const rawPoints = calculateRawCardPoints(countedCards, wildJokerRank);
  const totalPoints = Math.min(MAX_PENALTY_POINTS, rawPoints);

  return {
    totalPoints,
    rawPoints,
    capped: rawPoints > MAX_PENALTY_POINTS,
    hasPureSequence,
    ignoredGroups,
    countedGroups,
    countedCards,
  };
}

export type PlayerRoundOutcome =
  | { status: 'winner' }
  | { status: 'first_drop' }
  | { status: 'middle_drop' }
  | { status: 'invalid_declaration' }
  | { status: 'loss'; groups: readonly (readonly Card[])[]; wildJokerRank: Rank | null };

/**
 * Unified round score helper covering winning, drops, wrong declarations, and losing hands.
 */
export function calculateRoundScore(outcome: PlayerRoundOutcome): number {
  switch (outcome.status) {
    case 'winner':
      return 0;
    case 'first_drop':
      return calculateDropPenalty('first');
    case 'middle_drop':
      return calculateDropPenalty('middle');
    case 'invalid_declaration':
      return calculateInvalidDeclarationPenalty();
    case 'loss':
      return calculateHandPenalty(outcome.groups, outcome.wildJokerRank).totalPoints;
  }
}
