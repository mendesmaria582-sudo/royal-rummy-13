import { ArrowRight, RotateCcw, Trophy, XCircle } from 'lucide-react';
import { calculateRawCardPoints } from '../../scorer.ts';
import type { Card, MeldValidationResult, Rank } from '../../types.ts';
import { validateMeld } from '../../validator.ts';
import { PlayingCard } from './PlayingCard.tsx';

export interface PlayerRoundSummary {
  id: string;
  label: string;
  avatar?: string;
  groups: Card[][];
  roundPoints: number;
  totalSessionPoints: number;
  isWinner: boolean;
  statusText?: string;
}

export interface RoundEndSummary {
  title: string;
  subtitle: string;
  wildJokerRank: Rank;
  players: PlayerRoundSummary[];
}

interface ScoreboardModalProps {
  summary: RoundEndSummary;
  roundNumber: number;
  selfId?: string;
  canControlRound?: boolean;
  onNextRound: () => void;
  onNewMatch: () => void;
}

function MeldBadge({
  meld,
  wildJokerRank,
}: {
  meld: MeldValidationResult;
  wildJokerRank: Rank;
}) {
  if (meld.type === 'PURE_SEQUENCE') {
    return (
      <span className="inline-flex items-center rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300 border border-emerald-400/30">
        Pure Seq ✓
      </span>
    );
  }
  if (meld.type === 'IMPURE_SEQUENCE') {
    return (
      <span className="inline-flex items-center rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300 border border-sky-400/30">
        Impure Seq ✓
      </span>
    );
  }
  if (meld.type === 'SET') {
    return (
      <span className="inline-flex items-center rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300 border border-amber-400/30">
        Set ✓
      </span>
    );
  }

  const pts = calculateRawCardPoints(meld.cards, wildJokerRank);
  return (
    <span className="inline-flex items-center rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 border border-rose-400/30">
      Deadwood • {pts} pts
    </span>
  );
}

function HandRevealSection({
  summary,
  wildJokerRank,
}: {
  summary: PlayerRoundSummary;
  wildJokerRank: Rank;
}) {
  return (
    <div
      className={`rounded-xl border p-2.5 sm:p-3 ${
        summary.isWinner
          ? 'border-emerald-400/40 bg-emerald-950/35'
          : 'border-white/10 bg-black/25'
      }`}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {summary.avatar && <span className="text-sm">{summary.avatar}</span>}
          <span className="text-xs sm:text-sm font-bold text-white">
            {summary.label}
          </span>
          {summary.isWinner ? (
            <span className="rounded-full bg-emerald-500/25 px-2 py-0.5 text-[10px] font-bold text-emerald-300 border border-emerald-400/40">
              WINNER • 0 pts
            </span>
          ) : (
            <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300 border border-rose-400/30">
              {summary.statusText ? `${summary.statusText} • ` : ''}+{summary.roundPoints} pts
            </span>
          )}
        </div>
        <span className="text-[11px] font-semibold text-amber-200/80">
          Match Total:{' '}
          <strong className="text-amber-300">{summary.totalSessionPoints}</strong> pts
        </span>
      </div>

      <div className="flex flex-wrap gap-2.5">
        {summary.groups.map((group, idx) => {
          const meld = validateMeld(group, wildJokerRank);
          return (
            <div
              key={idx}
              className="flex flex-col gap-1 rounded-lg border border-white/10 bg-black/25 p-1.5"
            >
              <MeldBadge meld={meld} wildJokerRank={wildJokerRank} />
              <div className="flex items-center pl-1">
                {group.map((c, cIdx) => (
                  <div key={c.id} className={cIdx > 0 ? '-ml-3.5' : ''}>
                    <PlayingCard
                      card={c}
                      wildJokerRank={wildJokerRank}
                      size="sm"
                    />
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function ScoreboardModal({
  summary,
  roundNumber,
  selfId,
  canControlRound = true,
  onNextRound,
  onNewMatch,
}: ScoreboardModalProps) {
  const selfWon = selfId
    ? summary.players.some((p) => p.id === selfId && p.isWinner)
    : summary.players[0]?.isWinner;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4 backdrop-blur-sm">
      <div className="flex max-h-[94dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-amber-400/30 bg-[#07261b] shadow-2xl">
        {/* Header */}
        <div
          className={`flex items-center justify-between border-b border-white/10 px-4 py-3 ${
            selfWon
              ? 'bg-gradient-to-r from-emerald-900/70 to-emerald-800/40'
              : 'bg-gradient-to-r from-rose-950/70 to-amber-950/40'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {selfWon ? (
              <Trophy className="h-6 w-6 text-amber-300 shrink-0" />
            ) : (
              <XCircle className="h-6 w-6 text-rose-400 shrink-0" />
            )}
            <div>
              <h2 className="text-sm sm:text-base font-extrabold text-white leading-tight">
                Round {roundNumber} — {summary.title}
              </h2>
              <p className="text-[11px] sm:text-xs text-emerald-100/80">
                {summary.subtitle}
              </p>
            </div>
          </div>

          <div className="rounded-lg border border-amber-300/30 bg-black/30 px-2.5 py-1 text-right">
            <div className="text-[9px] uppercase tracking-wider text-amber-200/70">
              Wild Joker
            </div>
            <div className="text-xs font-extrabold text-amber-300">
              {summary.wildJokerRank}
            </div>
          </div>
        </div>

        {/* Scrollable hands breakdown */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3 sm:p-4">
          {summary.players.map((p) => (
            <HandRevealSection
              key={p.id}
              summary={p}
              wildJokerRank={summary.wildJokerRank}
            />
          ))}
        </div>

        {/* Footer actions */}
        <div className="flex items-center justify-between gap-2 border-t border-white/10 bg-black/30 px-4 py-2.5">
          {canControlRound ? (
            <>
              <button
                type="button"
                onClick={onNewMatch}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-semibold text-white/85 hover:bg-white/10 active:scale-95 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Match
              </button>

              <button
                type="button"
                onClick={onNextRound}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-400 to-yellow-500 px-4 py-2 text-xs sm:text-sm font-extrabold text-amber-950 shadow-lg hover:brightness-105 active:scale-95 cursor-pointer"
              >
                Next Round
                <ArrowRight className="h-4 w-4" />
              </button>
            </>
          ) : (
            <div className="w-full text-center text-xs font-semibold text-amber-200/80">
              Waiting for the room host to deal the next round…
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
