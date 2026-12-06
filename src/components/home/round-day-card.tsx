"use client";

import { Check } from "lucide-react";
import { startSessionAction } from "@/app/actions";
import { joinWords, shortDayName } from "@/lib/format";
import { useT } from "@/components/i18n/i18n-provider";

// One round-rail card. The next-up day starts (or resumes) its session
// directly — unless a session was already finished today; any other day asks
// first, so going off the order stays one tap but accidents don't. On a rest
// day the card is not a button at all.
export function RoundDayCard({
  dayId,
  dayName,
  position,
  isNext,
  isDone,
  disabled,
  nextDayName,
  trainedToday,
  exerciseCount,
}: {
  dayId: string;
  dayName: string;
  position: number;
  isNext: boolean;
  isDone: boolean;
  disabled: boolean;
  nextDayName: string | null;
  trainedToday: boolean;
  exerciseCount: number;
}) {
  const t = useT();
  const name = shortDayName(dayName);

  /** The confirm text before starting, or null to start directly. */
  function confirmText(): string | null {
    if (isDone) {
      return joinWords(t.home.startAgainPrefix, name, t.home.startAgainSuffix);
    }
    if (isNext) {
      return trainedToday
        ? joinWords(
            t.home.startNowPrefix,
            name,
            t.home.startNowSuffix,
            t.home.alreadyTrainedToday
          )
        : null;
    }
    const start = joinWords(t.home.startNowPrefix, name, t.home.startNowSuffix);
    if (!nextDayName) return start;
    const next = joinWords(
      t.home.nextUpIsPrefix,
      shortDayName(nextDayName),
      t.home.nextUpIsSuffix
    );
    return `${start} ${next}.`;
  }

  const cardClass = `flex h-[98px] w-[96px] flex-col overflow-hidden rounded-[14px] p-3 text-left ${
    isNext ? "border-[1.5px] border-primary bg-card-active" : "bg-card"
  } ${isDone && !isNext ? "opacity-65" : ""}`;

  const content = (
    <>
      <span
        className={`shrink-0 text-[10px] tracking-[0.18em] uppercase ${
          isNext ? "text-primary" : "text-muted-foreground"
        }`}
      >
        {isNext ? t.home.nextTag : position}
      </span>
      <span className="mt-1 line-clamp-2 shrink-0 font-display text-[18px] font-semibold leading-none uppercase">
        {name}
      </span>
      <span className="mt-auto flex shrink-0 items-center gap-1 whitespace-nowrap">
        {isDone ? (
          <>
            <Check className="size-[11px] shrink-0 text-success" strokeWidth={3} />
            <span className="text-[9px] tracking-[0.1em] text-success uppercase">
              {t.home.done}
            </span>
          </>
        ) : (
          <span
            className={`text-[9px] tracking-[0.1em] uppercase ${
              isNext ? "text-primary" : "text-muted-foreground"
            }`}
          >
            {exerciseCount}{" "}
            {exerciseCount === 1 ? t.home.exercise : t.home.exercises}
          </span>
        )}
      </span>
    </>
  );

  if (disabled) {
    return <div className={`shrink-0 ${cardClass}`}>{content}</div>;
  }

  return (
    <form
      action={startSessionAction}
      className="shrink-0"
      onSubmit={(e) => {
        const msg = confirmText();
        if (msg && !window.confirm(msg)) e.preventDefault();
      }}
    >
      <input type="hidden" name="dayId" value={dayId} />
      <button type="submit" className={cardClass}>
        {content}
      </button>
    </form>
  );
}
