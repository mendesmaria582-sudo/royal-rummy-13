export const SUITS = ['spades', 'hearts', 'diamonds', 'clubs'] as const;
export type Suit = (typeof SUITS)[number];

export const RANKS = [
  'A',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
  '10',
  'J',
  'Q',
  'K',
] as const;
export type Rank = (typeof RANKS)[number];

export type CardRank = Rank | 'JOKER';

export interface Card {
  /** Unique identifier across the 106-card double deck (e.g. "d1-spades-A", "d1-JOKER"). */
  id: string;
  /** Which of the two 52-card decks (or printed joker pair) this card belongs to. */
  deckIndex: 1 | 2;
  /** Null only for Printed Jokers. */
  suit: Suit | null;
  rank: CardRank;
  isPrintedJoker: boolean;
}

export const HAND_SIZE = 13;
export const DOUBLE_DECK_SIZE = 106;
export const MAX_PENALTY_POINTS = 80;
export const FIRST_DROP_POINTS = 20;
export const MIDDLE_DROP_POINTS = 40;
export const INVALID_DECLARATION_POINTS = 80;

export type MeldType = 'PURE_SEQUENCE' | 'IMPURE_SEQUENCE' | 'SET' | 'INVALID';

export interface MeldValidationResult {
  isValid: boolean;
  type: MeldType;
  /** All valid meld interpretations (e.g. 1 natural + 2 jokers can be both IMPURE_SEQUENCE and SET). */
  possibleTypes: Exclude<MeldType, 'INVALID'>[];
  cards: Card[];
  reason?: string;
}

export interface HandValidationResult {
  isValid: boolean;
  totalCards: number;
  pureSequenceCount: number;
  impureSequenceCount: number;
  totalSequenceCount: number;
  setCount: number;
  melds: MeldValidationResult[];
  errors: string[];
}

export interface PileState {
  closedPile: Card[];
  openPile: Card[];
}

export interface DealtGameState extends PileState {
  hands: Card[][];
  wildJokerCard: Card;
  wildJokerRank: Rank;
}

export type DropType = 'first' | 'middle';

export interface HandScoreResult {
  totalPoints: number;
  rawPoints: number;
  capped: boolean;
  hasPureSequence: boolean;
  ignoredGroups: MeldValidationResult[];
  countedGroups: Card[][];
  countedCards: Card[];
}
