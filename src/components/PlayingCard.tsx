import type { DragEvent } from 'react';
import { isPrintedJoker, isWildCardJoker } from '../../deck.ts';
import type { Card, Rank, Suit } from '../../types.ts';

interface PlayingCardProps {
  card?: Card;
  wildJokerRank?: Rank | null;
  faceDown?: boolean;
  selected?: boolean;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  onClick?: () => void;
  draggable?: boolean;
  onDragStart?: (e: DragEvent<HTMLButtonElement>) => void;
  className?: string;
  badgeText?: string;
}

const SUIT_SYMBOL: Record<Suit, string> = {
  spades: '♠',
  hearts: '♥',
  diamonds: '♦',
  clubs: '♣',
};

const SUIT_COLOR: Record<Suit, string> = {
  spades: 'text-slate-900',
  clubs: 'text-slate-900',
  hearts: 'text-rose-600',
  diamonds: 'text-rose-600',
};

const SIZE_CLASSES: Record<NonNullable<PlayingCardProps['size']>, string> = {
  xs: 'w-7 h-10 rounded',
  sm: 'w-11 h-16 rounded-md',
  md: 'w-[52px] h-[74px] sm:w-[60px] sm:h-[86px] rounded-lg',
  lg: 'w-[58px] h-[84px] sm:w-[68px] sm:h-[96px] md:w-[74px] md:h-[104px] rounded-lg',
};

export function PlayingCard({
  card,
  wildJokerRank = null,
  faceDown = false,
  selected = false,
  size = 'lg',
  onClick,
  draggable = false,
  onDragStart,
  className = '',
  badgeText,
}: PlayingCardProps) {
  const sizeClass = SIZE_CLASSES[size];

  if (faceDown || !card) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={!onClick}
        className={`relative shrink-0 ${sizeClass} border border-amber-300/60 bg-white p-[3px] shadow-[0_4px_10px_rgba(0,0,0,0.45)] transition-transform ${
          onClick ? 'cursor-pointer active:scale-95 hover:-translate-y-0.5' : 'cursor-default'
        } ${className}`}
      >
        <div className="card-back-pattern h-full w-full rounded-[4px] border border-amber-300/50 flex items-center justify-center">
          <div className="h-3/5 w-3/5 rounded-full border border-amber-200/40 bg-red-950/50 flex items-center justify-center">
            <span className="text-[9px] font-bold text-amber-200/80">★</span>
          </div>
        </div>
      </button>
    );
  }

  const printed = isPrintedJoker(card);
  const wild = isWildCardJoker(card, wildJokerRank);
  const suitChar = card.suit ? SUIT_SYMBOL[card.suit] : '★';
  const colorClass = printed
    ? 'text-purple-700'
    : card.suit
      ? SUIT_COLOR[card.suit]
      : 'text-slate-900';

  const isCompact = size === 'xs' || size === 'sm';

  return (
    <button
      type="button"
      onClick={onClick}
      draggable={draggable}
      onDragStart={onDragStart}
      aria-pressed={selected}
      className={`group relative shrink-0 ${sizeClass} bg-gradient-to-br from-white via-stone-50 to-stone-100 text-left shadow-[0_4px_12px_rgba(0,0,0,0.45)] transition-all duration-150 ${
        selected
          ? '-translate-y-2.5 sm:-translate-y-3 ring-2 ring-amber-400 border border-amber-400 shadow-[0_10px_20px_rgba(251,191,36,0.35)] z-20'
          : 'border border-stone-300 hover:-translate-y-0.5'
      } ${onClick ? 'cursor-pointer' : 'cursor-default'} ${className}`}
    >
      {/* Top-left rank & suit */}
      <div
        className={`absolute top-0.5 left-1 flex flex-col items-center leading-none font-bold ${colorClass}`}
      >
        <span className={isCompact ? 'text-[10px]' : 'text-[13px] sm:text-[15px]'}>
          {printed ? 'JK' : card.rank}
        </span>
        <span className={isCompact ? 'text-[9px]' : 'text-[11px] sm:text-[13px]'}>
          {suitChar}
        </span>
      </div>

      {/* Center artwork */}
      <div
        className={`flex h-full w-full items-center justify-center ${colorClass}`}
      >
        {printed ? (
          <div className="flex flex-col items-center justify-center">
            <span className={isCompact ? 'text-base' : 'text-2xl sm:text-3xl'}>
              🃏
            </span>
            {!isCompact && (
              <span className="text-[8px] font-extrabold tracking-wider text-purple-700 uppercase">
                Joker
              </span>
            )}
          </div>
        ) : (
          <span
            className={`${
              isCompact ? 'text-base' : 'text-2xl sm:text-3xl'
            } opacity-90 drop-shadow-[0_1px_0_rgba(0,0,0,0.06)]`}
          >
            {suitChar}
          </span>
        )}
      </div>

      {/* Bottom-right mirrored rank & suit */}
      {!isCompact && (
        <div
          className={`absolute bottom-0.5 right-1 flex flex-col items-center leading-none font-bold rotate-180 ${colorClass}`}
        >
          <span className="text-[11px] sm:text-[12px]">
            {printed ? 'JK' : card.rank}
          </span>
          <span className="text-[9px] sm:text-[10px]">{suitChar}</span>
        </div>
      )}

      {/* Wild Card Joker Indicator Ribbon */}
      {(wild || badgeText) && (
        <span
          className={`absolute -top-1.5 -right-1 rounded-full px-1 py-0.5 text-[7px] sm:text-[8px] font-black tracking-wide uppercase shadow ${
            wild
              ? 'bg-gradient-to-r from-amber-400 to-yellow-300 text-amber-950 border border-amber-600/40'
              : 'bg-emerald-500 text-white'
          }`}
        >
          {badgeText ?? 'WILD'}
        </span>
      )}
    </button>
  );
}
