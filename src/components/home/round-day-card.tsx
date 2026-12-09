"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { startCatchUpSessionAction, startSessionAction } from "@/app/actions";
import { joinWords, shortDayName } from "@/lib/format";
import { useT } from "@/components/i18n/i18n-provider";
import type { Dictionary } from "@/lib/i18n/dictionaries/en";

// Round-rail cards. The next-up step starts (or resumes) its session directly
// — unless a session was already finished today; any other step asks first,
// so going off the order stays one tap but accidents don't. On a rest day a
// card is not a button at all.

/** One plan day of the round. */
export function RoundDayCard({
  dayId,
  dayName,
  position,
  isNext,
  isDone,
  disabled,
  nextName,
  trainedToday,
  exerciseCount,
}: {
  dayId: string;
  dayName: string;
  position: number;
  isNext: boolean;
  isDone: boolean;
  disabled: boolean;
  /** Display name of the next-up step (a day or catch-up), if any. */
  nextName: string | null;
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
    return startConfirm(t, name, { isNext, nextName, trainedToday });
  }

  return (
    <RailCard
      action={startSessionAction}
      dayId={dayId}
      disabled={disabled}
      confirmText={confirmText}
      tag={isNext ? t.home.nextTag : String(position)}
      name={name}
      isNext={isNext}
      isDone={isDone}
      footer={
        <span className="whitespace-nowrap">
          {exerciseCount}{" "}
          {exerciseCount === 1 ? t.home.exercise : t.home.exercises}
        </span>
      }
    />
  );
}

/**
 * The round's catch-up step, after the plan's days. Done: ticked, not a
 * button (the round's catch-up cannot be started again). With an unfinished
 * catch-up session today it opens that session directly; otherwise it starts
 * catch-up when there is something to catch up, with the same confirmation as
 * a plan day.
 */
export function CatchUpCard({
  position,
  isNext,
  isDone,
  disabled,
  nextName,
  trainedToday,
  pickCount,
  hasOpenSession,
}: {
  position: number;
  isNext: boolean;
  isDone: boolean;
  disabled: boolean;
  nextName: string | null;
  trainedToday: boolean;
  pickCount: number;
  hasOpenSession: boolean;
}) {
  const t = useT();
  const name = t.common.catchUp;
  const startable = !isDone && (hasOpenSession || pickCount > 0);

  return (
    <RailCard
      action={startCatchUpSessionAction}
      disabled={disabled || !startable}
      confirmText={() =>
        hasOpenSession
          ? null
          : startConfirm(t, name, { isNext, nextName, trainedToday })
      }
      tag={isNext ? t.home.nextTag : String(position)}
      name={name}
      // One long word in some languages ("Nachholen"): break it with a
      // hyphen rather than clip it.
      hyphenate
      isNext={isNext}
      isDone={isDone}
      footer={
        pickCount > 0 ? (
          <span className="whitespace-nowrap">
            {pickCount} {pickCount === 1 ? t.home.exercise : t.home.exercises}
          </span>
        ) : (
          <span className="leading-tight">{t.home.catchUpNothingYet}</span>
        )
      }
    />
  );
}

/**
 * Confirm before starting a step that is not done: none for the next-up step
 * unless a session was finished today; for any other step, name what is next.
 */
function startConfirm(
  t: Dictionary,
  name: string,
  {
    isNext,
    nextName,
    trainedToday,
  }: { isNext: boolean; nextName: string | null; trainedToday: boolean }
): string | null {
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
  if (!nextName) return start;
  const next = joinWords(t.home.nextUpIsPrefix, nextName, t.home.nextUpIsSuffix);
  return `${start} ${next}.`;
}

/** The card itself: a start form, or a plain box when it cannot start. */
function RailCard({
  action,
  dayId,
  disabled,
  confirmText,
  tag,
  name,
  hyphenate = false,
  isNext,
  isDone,
  footer,
}: {
  action: (formData: FormData) => Promise<void>;
  dayId?: string;
  disabled: boolean;
  confirmText: () => string | null;
  tag: string;
  name: string;
  hyphenate?: boolean;
  isNext: boolean;
  isDone: boolean;
  /** Shown at the bottom unless the step is done. */
  footer: ReactNode;
}) {
  const t = useT();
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
        {tag}
      </span>
      <span
        className={`mt-1 line-clamp-2 shrink-0 font-display text-[18px] font-semibold leading-none uppercase ${
          hyphenate ? "hyphens-auto" : ""
        }`}
      >
        {name}
      </span>
      <span className="mt-auto flex shrink-0 items-center gap-1">
        {isDone ? (
          <>
            <Check className="size-[11px] shrink-0 text-success" strokeWidth={3} />
            <span className="whitespace-nowrap text-[9px] tracking-[0.1em] text-success uppercase">
              {t.home.done}
            </span>
          </>
        ) : (
          <span
            className={`text-[9px] tracking-[0.1em] uppercase ${
              isNext ? "text-primary" : "text-muted-foreground"
            }`}
          >
            {footer}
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
      action={action}
      className="shrink-0"
      onSubmit={(e) => {
        const msg = confirmText();
        if (msg && !window.confirm(msg)) e.preventDefault();
      }}
    >
      {dayId && <input type="hidden" name="dayId" value={dayId} />}
      <button type="submit" className={cardClass}>
        {content}
      </button>
    </form>
  );
}
