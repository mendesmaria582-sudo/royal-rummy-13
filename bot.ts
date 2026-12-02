import { isAnyJoker, isPrintedJoker } from './deck.ts';
import { calculateHandPenalty, calculateRawCardPoints, getCardPoints } from './scorer.ts';
import {
  HAND_SIZE,
  RANKS,
  SUITS,
  type Card,
  type MeldValidationResult,
  type Rank,
} from './types.ts';
import {
  isImpureSequence,
  isPureSequence,
  isValidSet,
  validateHand,
  validateMeld,
} from './validator.ts';

const RANK_INDEX_LOW: Record<Rank, number> = {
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

const RANK_INDEX_HIGH: Record<Rank, number> = {
  ...RANK_INDEX_LOW,
  A: 14,
};

interface CandidateMeld {
  mask: number;
  cards: Card[];
  validation: MeldValidationResult;
  priority: number; // Higher is preferred: PURE_SEQUENCE > IMPURE_SEQUENCE > SET
  isPure: boolean;
  isSeq: boolean;
  points: number;
}

export interface OptimizedHand {
  /** Valid melds followed by a deadwood group (if any ungrouped cards remain). */
  groups: Card[][];
  validMelds: MeldValidationResult[];
  deadwood: Card[];
  isValidDeclaration: boolean;
  pureSequenceCount: number;
  totalSequenceCount: number;
  deadwoodPoints: number;
  penaltyPoints: number;
}

export type BotDrawChoice = 'open' | 'closed';

export type BotTurnAction =
  | {
      action: 'declare';
      discardCard: Card;
      declaredGroups: Card[][];
      evaluation: OptimizedHand;
    }
  | {
      action: 'discard';
      discardCard: Card;
      remainingGroups: Card[][];
      evaluation: OptimizedHand;
    };

function combinations<T>(items: readonly T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (k > items.length) return [];
  const results: T[][] = [];
  const current: T[] = [];

  const backtrack = (start: number) => {
    if (current.length === k) {
      results.push([...current]);
      return;
    }
    for (let i = start; i <= items.length - (k - current.length); i++) {
      current.push(items[i]);
      backtrack(i + 1);
      current.pop();
    }
  };

  backtrack(0);
  return results;
}

function buildCandidateMelds(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
): CandidateMeld[] {
  const indexById = new Map<string, number>();
  cards.forEach((c, idx) => indexById.set(c.id, idx));

  const jokers = cards.filter((c) => isAnyJoker(c, wildJokerRank));
  const naturals = cards.filter((c) => !isAnyJoker(c, wildJokerRank));
  const seenMasks = new Set<number>();
  const candidates: CandidateMeld[] = [];

  const registerCandidate = (meldCards: Card[]) => {
    if (meldCards.length < 3 || meldCards.length > 6) {
      return;
    }
    let mask = 0;
    for (const c of meldCards) {
      const idx = indexById.get(c.id);
      if (idx === undefined) return;
      const bit = 1 << idx;
      if ((mask & bit) !== 0) return; // duplicate card
      mask |= bit;
    }
    if (seenMasks.has(mask)) {
      return;
    }

    const validation = validateMeld(meldCards, wildJokerRank);
    if (!validation.isValid) {
      return;
    }

    seenMasks.add(mask);
    const isPure = validation.type === 'PURE_SEQUENCE';
    const isSeq =
      isPure || validation.possibleTypes.includes('IMPURE_SEQUENCE');
    const priority = isPure ? 3 : isSeq ? 2 : 1;
    const points = meldCards.reduce(
      (sum, c) => sum + getCardPoints(c, wildJokerRank),
      0,
    );

    candidates.push({
      mask,
      cards: meldCards,
      validation,
      priority,
      isPure,
      isSeq,
      points,
    });
  };

  // 1. Pure Sequences (may include wild-rank cards in their natural suit & rank)
  const nonPrinted = cards.filter((c) => !isPrintedJoker(c) && c.suit !== null);
  for (const suit of SUITS) {
    const suited = nonPrinted.filter((c) => c.suit === suit);
    if (suited.length < 3) continue;

    for (const aceMode of ['low', 'high'] as const) {
      const rankMap = aceMode === 'low' ? RANK_INDEX_LOW : RANK_INDEX_HIGH;
      const byVal = new Map<number, Card[]>();
      for (const c of suited) {
        const val = rankMap[c.rank as Rank];
        const list = byVal.get(val) ?? [];
        list.push(c);
        byVal.set(val, list);
      }
      const sortedVals = [...byVal.keys()].sort((a, b) => a - b);
      for (let i = 0; i < sortedVals.length; i++) {
        const run: Card[] = [byVal.get(sortedVals[i])![0]];
        for (let j = i + 1; j < sortedVals.length; j++) {
          if (sortedVals[j] !== sortedVals[j - 1] + 1) break;
          run.push(byVal.get(sortedVals[j])![0]);
          if (run.length >= 3 && run.length <= 6 && isPureSequence(run)) {
            registerCandidate([...run]);
          }
        }
      }
    }
  }

  // 2. Impure Sequences (naturals in same suit + jokers filling gaps/ends)
  for (const suit of SUITS) {
    const suitedNaturals = naturals.filter((c) => c.suit === suit);
    if (suitedNaturals.length === 0) continue;

    for (const aceMode of ['low', 'high'] as const) {
      const rankMap = aceMode === 'low' ? RANK_INDEX_LOW : RANK_INDEX_HIGH;
      // Deduplicate identical ranks in the same suit (2-deck duplicates)
      const uniqueByVal = new Map<number, Card>();
      for (const c of suitedNaturals) {
        const val = rankMap[c.rank as Rank];
        if (!uniqueByVal.has(val)) {
          uniqueByVal.set(val, c);
        }
      }
      const sorted = [...uniqueByVal.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([val, c]) => ({ val, card: c }));

      for (let i = 0; i < sorted.length; i++) {
        for (let j = i; j < sorted.length; j++) {
          const slice = sorted.slice(i, j + 1);
          const span = slice[slice.length - 1].val - slice[0].val + 1;
          const missing = span - slice.length;
          if (missing > jokers.length) continue;

          const baseCards = slice.map((s) => s.card);
          const minNeededJokers = Math.max(missing, 3 - baseCards.length);
          const maxJokers = Math.min(jokers.length, 5 - baseCards.length);
          for (let jk = minNeededJokers; jk <= maxJokers; jk++) {
            for (const jokerCombo of combinations(jokers, jk)) {
              const combo = [...baseCards, ...jokerCombo];
              if (isImpureSequence(combo, wildJokerRank)) {
                registerCandidate(combo);
              }
            }
          }
        }
      }
    }
  }

  // 3. Sets (distinct-suit naturals of same rank + jokers)
  for (const rank of RANKS) {
    const rankNaturals = naturals.filter((c) => c.rank === rank);
    if (rankNaturals.length === 0) continue;

    // Keep one card per suit
    const uniqueSuitCards: Card[] = [];
    const seenSuit = new Set<string>();
    for (const c of rankNaturals) {
      if (c.suit && !seenSuit.has(c.suit)) {
        seenSuit.add(c.suit);
        uniqueSuitCards.push(c);
      }
    }

    // Subsets of 1..uniqueSuitCards.length naturals combined with jokers to form size 3 or 4
    const subsetCount = 1 << uniqueSuitCards.length;
    for (let sMask = 1; sMask < subsetCount; sMask++) {
      const natSubset: Card[] = [];
      for (let b = 0; b < uniqueSuitCards.length; b++) {
        if ((sMask & (1 << b)) !== 0) {
          natSubset.push(uniqueSuitCards[b]);
        }
      }
      if (natSubset.length > 4) continue;

      for (const targetSize of [3, 4]) {
        const neededJokers = targetSize - natSubset.length;
        if (neededJokers < 0 || neededJokers > jokers.length) continue;
        for (const jokerCombo of combinations(jokers, neededJokers)) {
          const combo = [...natSubset, ...jokerCombo];
          if (isValidSet(combo, wildJokerRank)) {
            registerCandidate(combo);
          }
        }
      }
    }
  }

  // 4. All-joker fallback meld if 3+ jokers exist and at least 1 is a Wild Card Joker
  if (jokers.length >= 3) {
    for (const jokerCombo of combinations(jokers, 3)) {
      if (
        jokerCombo.some((c) => c.suit !== null) &&
        (isImpureSequence(jokerCombo, wildJokerRank) ||
          isValidSet(jokerCombo, wildJokerRank))
      ) {
        registerCandidate(jokerCombo);
      }
    }
  }

  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.cards.length - a.cards.length;
  });

  return candidates;
}

interface BestPacking {
  indices: number[];
  usedMask: number;
  isValidDeclaration: boolean;
  pureCount: number;
  seqCount: number;
  deadwoodPoints: number;
  meldCardCount: number;
}

function isBetterPacking(
  isValidDeclaration: boolean,
  pureCount: number,
  seqCount: number,
  deadwoodPoints: number,
  meldCardCount: number,
  best: BestPacking,
): boolean {
  if (isValidDeclaration !== best.isValidDeclaration) {
    return isValidDeclaration;
  }
  const aHasPure = pureCount >= 1;
  const bHasPure = best.pureCount >= 1;
  if (aHasPure !== bHasPure) {
    return aHasPure;
  }
  const aHasTwoSeq = seqCount >= 2;
  const bHasTwoSeq = best.seqCount >= 2;
  if (aHasTwoSeq !== bHasTwoSeq) {
    return aHasTwoSeq;
  }
  if (deadwoodPoints !== best.deadwoodPoints) {
    return deadwoodPoints < best.deadwoodPoints;
  }
  if (pureCount !== best.pureCount) {
    return pureCount > best.pureCount;
  }
  if (seqCount !== best.seqCount) {
    return seqCount > best.seqCount;
  }
  return meldCardCount > best.meldCardCount;
}

function popcount(mask: number): number {
  let count = 0;
  let m = mask;
  while (m !== 0) {
    m &= m - 1;
    count++;
  }
  return count;
}

/**
 * Finds the best non-overlapping meld grouping for a hand of 13 (or 14) cards,
 * maximizing valid Rummy declarations, Pure Sequences, and minimizing deadwood points.
 */
export function optimizeHandGroups(
  cards: readonly Card[],
  wildJokerRank: Rank | null,
  prebuiltCandidates?: CandidateMeld[],
): OptimizedHand {
  const candidates = prebuiltCandidates ?? buildCandidateMelds(cards, wildJokerRank);
  const totalRawPoints = cards.reduce(
    (sum, c) => sum + getCardPoints(c, wildJokerRank),
    0,
  );
  const allMask = (1 << cards.length) - 1;
  const isTarget13 = cards.length === HAND_SIZE;

  let best: BestPacking = {
    indices: [],
    usedMask: 0,
    isValidDeclaration: false,
    pureCount: 0,
    seqCount: 0,
    deadwoodPoints: totalRawPoints,
    meldCardCount: 0,
  };

  let iterations = 0;
  const MAX_ITERATIONS = 500;
  const currentIndices: number[] = [];

  const dfs = (
    startIndex: number,
    usedMask: number,
    pureCount: number,
    seqCount: number,
    meldPoints: number,
    meldCardCount: number,
  ) => {
    if (iterations++ > MAX_ITERATIONS || best.isValidDeclaration) return;

    if (currentIndices.length > 0) {
      const deadwoodPoints = totalRawPoints - meldPoints;
      const isValidDecl =
        isTarget13 &&
        usedMask === allMask &&
        pureCount >= 1 &&
        seqCount >= 2;

      if (
        isBetterPacking(
          isValidDecl,
          pureCount,
          seqCount,
          deadwoodPoints,
          meldCardCount,
          best,
        )
      ) {
        best = {
          indices: [...currentIndices],
          usedMask,
          isValidDeclaration: isValidDecl,
          pureCount,
          seqCount,
          deadwoodPoints,
          meldCardCount,
        };
      }
      if (best.isValidDeclaration) return;
    }

    for (let i = startIndex; i < candidates.length; i++) {
      if (iterations > MAX_ITERATIONS || best.isValidDeclaration) return;
      const cand = candidates[i];
      if ((usedMask & cand.mask) !== 0) continue;

      currentIndices.push(i);
      dfs(
        i + 1,
        usedMask | cand.mask,
        pureCount + (cand.isPure ? 1 : 0),
        seqCount + (cand.isSeq ? 1 : 0),
        meldPoints + cand.points,
        meldCardCount + cand.cards.length,
      );
      currentIndices.pop();
    }
  };

  dfs(0, 0, 0, 0, 0, 0);

  const validMelds = best.indices.map((idx) => candidates[idx].validation);
  const deadwood = cards.filter((_, idx) => (best.usedMask & (1 << idx)) === 0);
  const groups: Card[][] = validMelds.map((m) => [...m.cards]);
  if (deadwood.length > 0) {
    groups.push(deadwood);
  }

  const pureSequenceCount = best.pureCount;
  const totalSequenceCount = best.seqCount;

  let isValidDeclaration = false;
  let penaltyPoints = calculateRawCardPoints(deadwood, wildJokerRank);

  if (cards.length === HAND_SIZE) {
    const handCheck = validateHand(groups, wildJokerRank);
    isValidDeclaration = handCheck.isValid;
    penaltyPoints = isValidDeclaration
      ? 0
      : calculateHandPenalty(groups, wildJokerRank).totalPoints;
  }

  return {
    groups,
    validMelds,
    deadwood,
    isValidDeclaration,
    pureSequenceCount,
    totalSequenceCount,
    deadwoodPoints: best.deadwoodPoints,
    penaltyPoints,
  };
}

/**
 * Decides whether the Bot draws from the Open Pile or Closed Pile.
 * Draws from Open Pile if the top card completes a sequence or set
 * (or completes a winning 13-card hand). Otherwise draws from Closed Pile.
 */
export function decideBotDraw(
  botHand13: readonly Card[],
  topOpenCard: Card | undefined,
  wildJokerRank: Rank | null,
): BotDrawChoice {
  if (!topOpenCard) {
    return 'closed';
  }

  if (isAnyJoker(topOpenCard, wildJokerRank)) {
    return 'open';
  }

  const withOpen = [...botHand13, topOpenCard];
  const openCandidates = buildCandidateMelds(withOpen, wildJokerRank);
  const openCardIndex = botHand13.length;
  const openCardBit = 1 << openCardIndex;

  // Fast exit: if topOpenCard doesn't participate in ANY valid meld with botHand13, draw Closed!
  const touchesAnyMeld = openCandidates.some(
    (c) => (c.mask & openCardBit) !== 0,
  );
  if (!touchesAnyMeld) {
    return 'closed';
  }

  const baseline = optimizeHandGroups(botHand13, wildJokerRank);

  for (let dIdx = 0; dIdx < botHand13.length; dIdx++) {
    const discardBit = 1 << dIdx;

    const usableFromPrebuilt = openCandidates.some(
      (c) => (c.mask & discardBit) === 0 && (c.mask & openCardBit) !== 0,
    );
    if (!usableFromPrebuilt) continue;

    const remaining13 = botHand13.filter((_, idx) => idx !== dIdx).concat(topOpenCard);
    const nextOpt = optimizeHandGroups(remaining13, wildJokerRank);

    if (nextOpt.isValidDeclaration) {
      return 'open';
    }

    const usesOpenCardInMeld = nextOpt.validMelds.some((meld) =>
      meld.cards.some((c) => c.id === topOpenCard.id),
    );
    if (!usesOpenCardInMeld) {
      continue;
    }

    const completesMoreMelds =
      nextOpt.validMelds.length > baseline.validMelds.length ||
      nextOpt.pureSequenceCount > baseline.pureSequenceCount ||
      nextOpt.totalSequenceCount > baseline.totalSequenceCount;

    const shrinksDeadwoodViaMeld =
      nextOpt.validMelds.length >= baseline.validMelds.length &&
      nextOpt.deadwoodPoints < baseline.deadwoodPoints;

    if (completesMoreMelds || shrinksDeadwoodViaMeld) {
      return 'open';
    }
  }

  return 'closed';
}

function synergyScore(card: Card, others: readonly Card[]): number {
  if (isPrintedJoker(card) || card.suit === null) {
    return 100;
  }
  let synergy = 0;
  const val = RANK_INDEX_LOW[card.rank as Rank];
  for (const other of others) {
    if (other.id === card.id || isPrintedJoker(other) || other.suit === null) {
      continue;
    }
    if (other.rank === card.rank && other.suit !== card.suit) {
      synergy += 2; // pair toward a set
    }
    if (other.suit === card.suit) {
      const diff = Math.abs(RANK_INDEX_LOW[other.rank as Rank] - val);
      if (diff === 1) synergy += 3;
      else if (diff === 2) synergy += 1;
    }
  }
  return synergy;
}

/**
 * Given the Bot's 14 cards after drawing, automatically declares if any 1-card
 * discard leaves a valid 13-card hand; otherwise discards the highest-point
 * ungrouped card (avoiding Jokers unless forced).
 */
export function decideBotDiscardOrDeclare(
  botHand14: readonly Card[],
  wildJokerRank: Rank | null,
  forbiddenDiscardId?: string,
): BotTurnAction {
  if (botHand14.length !== HAND_SIZE + 1) {
    throw new Error(
      `Bot discard decision requires 14 cards (received ${botHand14.length}).`,
    );
  }

  // 1. Fast pre-check: a valid 13-card declaration requires >= 1 Pure Sequence,
  // >= 2 sequences, and at least 13 cards covered by candidate melds.
  const candidates14 = buildCandidateMelds(botHand14, wildJokerRank);
  let unionMask = 0;
  let hasPureCandidate = false;
  let seqCandidateCount = 0;
  for (const c of candidates14) {
    unionMask |= c.mask;
    if (c.isPure) hasPureCandidate = true;
    if (c.isSeq) seqCandidateCount++;
  }

  if (hasPureCandidate && seqCandidateCount >= 2 && popcount(unionMask) >= HAND_SIZE) {
    for (let idx = 0; idx < botHand14.length; idx++) {
      if (popcount(unionMask & ~(1 << idx)) < HAND_SIZE) {
        continue;
      }
      const candidate = botHand14[idx];
      const remaining13 = botHand14.filter((c) => c.id !== candidate.id);
      const opt = optimizeHandGroups(remaining13, wildJokerRank);
      if (opt.isValidDeclaration) {
        return {
          action: 'declare',
          discardCard: candidate,
          declaredGroups: opt.groups,
          evaluation: opt,
        };
      }
    }
  }

  // 2. Optimize the 14-card hand (reusing candidates14!) to isolate ungrouped deadwood cards
  const opt14 = optimizeHandGroups(botHand14, wildJokerRank, candidates14);
  const deadwoodPool = opt14.deadwood.filter(
    (c) => c.id !== forbiddenDiscardId,
  );
  const activeDeadwood =
    deadwoodPool.length > 0 ? deadwoodPool : opt14.deadwood;

  if (activeDeadwood.length > 0) {
    const nonJokers = activeDeadwood.filter(
      (c) => !isAnyJoker(c, wildJokerRank),
    );
    const discardPool = nonJokers.length > 0 ? nonJokers : activeDeadwood;

    const chosenDiscard = [...discardPool].sort((a, b) => {
      const ptsDiff =
        getCardPoints(b, wildJokerRank) - getCardPoints(a, wildJokerRank);
      if (ptsDiff !== 0) return ptsDiff;
      // Tie-breaker: discard card with lower synergy to remaining deadwood
      return (
        synergyScore(a, activeDeadwood) - synergyScore(b, activeDeadwood)
      );
    })[0];

    const remaining13 = botHand14.filter((c) => c.id !== chosenDiscard.id);
    const finalOpt = optimizeHandGroups(remaining13, wildJokerRank);
    return {
      action: 'discard',
      discardCard: chosenDiscard,
      remainingGroups: finalOpt.groups,
      evaluation: finalOpt,
    };
  }

  // 3. Fallback when all 14 cards sit inside overlapping melds without a valid declaration:
  // pick the 1-card discard that preserves the best 13-card evaluation & drops highest points.
  const candidates = botHand14.filter((c) => c.id !== forbiddenDiscardId);
  const pool = candidates.length > 0 ? candidates : [...botHand14];

  let bestDiscard = pool[0];
  let bestOpt = optimizeHandGroups(
    botHand14.filter((c) => c.id !== bestDiscard.id),
    wildJokerRank,
  );

  for (let i = 1; i < pool.length; i++) {
    const c = pool[i];
    const opt = optimizeHandGroups(
      botHand14.filter((x) => x.id !== c.id),
      wildJokerRank,
    );
    const betterPenalty = opt.penaltyPoints < bestOpt.penaltyPoints;
    const samePenaltyHigherDiscard =
      opt.penaltyPoints === bestOpt.penaltyPoints &&
      getCardPoints(c, wildJokerRank) >
        getCardPoints(bestDiscard, wildJokerRank);
    if (betterPenalty || samePenaltyHigherDiscard) {
      bestDiscard = c;
      bestOpt = opt;
    }
  }

  return {
    action: 'discard',
    discardCard: bestDiscard,
    remainingGroups: bestOpt.groups,
    evaluation: bestOpt,
  };
}
