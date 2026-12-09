import Link from "next/link";
import {
  getActiveProgram,
  getProgramDayCounts,
  getDayExercises,
  getCoachingInput,
  getHomeLedger,
  getBodyweightEntries,
} from "@/lib/queries";
import { getRoundState } from "@/lib/round";
import { roundProgress } from "@/lib/catchup";
import { buildCoachNote } from "@/lib/coach";
import { weeklyAverages } from "@/lib/bodyweight";
import { getNutritionConfig } from "@/lib/nutrition-config";
import {
  formatOneDecimal,
  formatWeight,
  joinWords,
  shortDayName,
} from "@/lib/format";
import { getDict } from "@/lib/i18n/server";
import {
  startSessionAction,
  startFreestyleSessionAction,
  startCatchUpSessionAction,
  logoutAction,
  postponeDeloadAction,
} from "@/app/actions";
import { CatchUpCard, RoundDayCard } from "@/components/home/round-day-card";
import { NewRoundButton } from "@/components/home/new-round-button";
import { SkipCatchUpButton } from "@/components/home/skip-catch-up-button";
import {
  Flame,
  SlidersHorizontal,
  LockKeyhole,
  ArrowRight,
  Check,
  Moon,
  BarChart3,
  Shuffle,
} from "lucide-react";

// Reads the database and resolves the round and "today" — must render per
// request, never prerendered at build time (which would freeze the data).
export const dynamic = "force-dynamic";

/** A tiny inline sparkline path over `values`, scaled to a w×h box. */
function sparklinePath(values: number[], w: number, h: number): string {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * h;
      return `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

export default async function Home() {
  const [program, t] = await Promise.all([getActiveProgram(), getDict()]);

  if (!program) {
    return (
      <div className="py-20 text-center">
        <h1 className="text-xl font-semibold">{t.home.noProgramTitle}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {t.home.noProgramBefore}{" "}
          <code className="rounded bg-muted px-1.5 py-0.5">npm run db:seed</code>{" "}
          {t.home.noProgramAfter}
        </p>
      </div>
    );
  }

  const [state, counts, snapshot, ledger, bwEntries, nutrition] =
    await Promise.all([
      getRoundState(),
      getProgramDayCounts(program.id),
      getCoachingInput(),
      getHomeLedger(),
      getBodyweightEntries(),
      getNutritionConfig(),
    ]);

  const { days, nextDay, catchUp } = state;
  // Catch-up is one more step of the round while it is open, next or done.
  const progress = roundProgress({
    days,
    doneDayIds: state.doneDayIds,
    complete: false, // the state already describes the round after any advance
    catchUp: catchUp.status,
  });
  const catchUpIsNext = progress.next?.kind === "catchUp";
  const showCatchUpCard =
    catchUp.status === "open" ||
    catchUp.status === "next" ||
    catchUp.status === "done";

  // Proactive, no-AI coach note — scoped to the NEXT-UP day: it only surfaces
  // lifts you're about to train (no "bench is ready" on leg day), and shows
  // nothing without a next day (so none when catch-up is next) or when it
  // holds nothing actionable.
  const nextDayExercises = nextDay ? await getDayExercises(nextDay.id) : [];
  const nextNames = new Set(nextDayExercises.map((e) => e.name));
  const note = snapshot && nextDay ? buildCoachNote(snapshot) : null;
  const noteItems = note
    ? [
        ...note.plateau
          .filter((p) => nextNames.has(p.name))
          .map((p) => ({
            key: `p-${p.name}`,
            name: p.name,
            tag: `${p.sessions} ${t.coachNote.sessions}`,
            good: false,
          })),
        ...note.ready
          .filter((r) => nextNames.has(r.name))
          .map((r) => ({
            key: `r-${r.name}`,
            name: r.name,
            tag: `+${r.incMin} ${t.home.kgReady}`,
            good: true,
          })),
      ].slice(0, 3)
    : [];
  const readyCount = note
    ? note.ready.filter((r) => nextNames.has(r.name)).length
    : 0;

  // "last trained 3 days ago" / "last trained today" / "not trained yet".
  const daysAgo = state.nextDayLastTrainedDaysAgo;
  const lastTrained =
    daysAgo == null
      ? t.home.notTrainedYet
      : daysAgo === 0
        ? t.home.lastTrainedToday
        : joinWords(
            t.home.lastTrainedPrefix,
            daysAgo,
            daysAgo === 1 ? t.home.lastTrainedDay : t.home.lastTrainedDays
          );
  // The next-up step: a plan day, or catch-up once every day is done.
  const nextName = catchUpIsNext
    ? t.common.catchUp
    : nextDay
      ? shortDayName(nextDay.name)
      : null;
  // Already trained today (and not a rest day): the heading names that day,
  // and the next step is only named below the "Forged today" box.
  const forgedName =
    !state.isRestDay && state.trainedTodayDayName
      ? state.trainedTodayIsCatchUp
        ? t.common.catchUp
        : shortDayName(state.trainedTodayDayName)
      : null;
  // The catch-up block (picks, start, skip): only when it is next and can be
  // started now; the rest and "Forged today" states just name it.
  const showCatchUpBlock =
    catchUpIsNext && !state.isRestDay && !state.trainedToday;

  // Bodyweight mini: latest weekly average, this-week delta, and a sparkline.
  const bwPoints = weeklyAverages(
    bwEntries.map((e) => ({ weightKg: e.weightKg, measuredAt: e.measuredAt }))
  );
  const latestBw = bwPoints.at(-1)?.avgWeightKg ?? null;
  const prevBw = bwPoints.at(-2)?.avgWeightKg ?? null;
  const bwDelta = latestBw != null && prevBw != null ? latestBw - prevBw : null;
  const spark = sparklinePath(
    bwPoints.slice(-7).map((p) => p.avgWeightKg),
    52,
    18
  );
  const goal = nutrition.config.goal;
  // A change "in the right direction" for the goal is the green case.
  const bwGood =
    bwDelta == null
      ? true
      : goal === "gain"
        ? bwDelta >= 0
        : goal === "cut"
          ? bwDelta <= 0
          : Math.abs(bwDelta) < 0.3;

  return (
    // Cancel the layout's 16px gutter / top pad so the screen runs to a true
    // 22px gutter and the round rail can bleed to the edge, per the design.
    <div className="-mx-4 -mt-5 animate-[fadeIn_0.3s_ease]">
      {/* Header */}
      <header className="flex items-center justify-between px-[22px] pt-2">
        <div className="flex items-center gap-2">
          <Flame className="size-4 text-primary" fill="currentColor" />
          <span className="font-display text-xl font-bold tracking-[0.18em]">
            FORGE
          </span>
        </div>
        <div className="flex items-center gap-3.5 text-muted-foreground">
          <Link
            href="/statistics"
            aria-label={t.home.statistics}
            className="transition-colors hover:text-foreground"
          >
            <BarChart3 className="size-[17px]" />
          </Link>
          <Link
            href="/settings"
            aria-label={t.home.settings}
            className="transition-colors hover:text-foreground"
          >
            <SlidersHorizontal className="size-[17px]" />
          </Link>
          <form action={logoutAction} className="flex">
            <button
              type="submit"
              aria-label={t.home.lockApp}
              className="transition-colors hover:text-foreground"
            >
              <LockKeyhole className="size-4" />
            </button>
          </form>
        </div>
      </header>

      {/* Next-up block. States, in order: rest weekday (no starting at all),
          already trained today (done box, names what is next), catch-up or
          the next day to start, no plan days (only Freestyle). */}
      <section className="px-[22px] pt-[22px]">
        <p className="font-semibold text-[12px] tracking-[0.22em] text-primary uppercase">
          {t.home.round} {state.displayRound}
        </p>
        <h1 className="mt-2 font-display text-[56px] font-bold leading-[0.92] tracking-[0.01em] uppercase">
          {forgedName ??
            (state.isRestDay
              ? t.home.restDayTitle
              : (nextName ?? t.home.noPlanDaysTitle))}
        </h1>
        {!forgedName && (
          <p className="mt-2.5 text-[12px] tracking-[0.18em] text-muted-foreground uppercase">
            {(() => {
              if (state.isRestDay) {
                return nextName
                  ? `${joinWords(t.home.restNoTraining, t.home.restNextUp, nextName)}.`
                  : t.home.restNoTraining;
              }
              if (catchUpIsNext) {
                const n = catchUp.picks.length;
                return joinWords(
                  n,
                  n === 1 ? t.home.exercise : t.home.exercises,
                  t.home.catchUpPicksSuffix
                );
              }
              if (!nextDay) return t.home.noPlanDaysBody;
              const n = counts.get(nextDay.id) ?? 0;
              const extras = nextDayExercises.filter((e) => e.isExtra).length;
              const musts = nextDayExercises.length - extras;
              return [
                extras > 0
                  ? `${musts} ${musts === 1 ? t.home.mustCount : t.home.mustsCount} · ${extras} ${extras === 1 ? t.home.extraCount : t.home.extrasCount}`
                  : `${n} ${n === 1 ? t.home.exercise : t.home.exercises}`,
                readyCount > 0 ? `${readyCount} ${t.home.liftsReady}` : null,
                lastTrained,
              ]
                .filter(Boolean)
                .join(" · ");
            })()}
          </p>
        )}

        {state.isDeload && (
          <div className="mt-3.5 flex items-center justify-between gap-2 rounded-[12px] bg-card px-3.5 py-2.5">
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Moon className="size-3.5 shrink-0" />
              {t.home.deloadNotice}
            </span>
            {/* Skipping is all-or-nothing: once a deload session exists this
                round, hide the button — skipping mid-round would leave the
                split half-deloaded (some days light, the others never). */}
            {!state.deloadStarted && (
              <form action={postponeDeloadAction}>
                <button
                  type="submit"
                  className="shrink-0 rounded-md px-2 py-1 text-xs font-medium text-primary hover:bg-primary/10"
                >
                  {t.home.postpone}
                </button>
              </form>
            )}
          </div>
        )}

        {!state.isRestDay &&
          (state.trainedToday ? (
            <>
              <div className="mt-3.5 flex h-[50px] items-center justify-center gap-2 rounded-[12px] border-[1.5px] border-success/40">
                <Check className="size-[15px] text-success" strokeWidth={3} />
                <span className="font-display text-[19px] font-semibold tracking-[0.14em] text-success uppercase">
                  {t.home.forgedToday}
                </span>
              </div>
              {nextName && (
                <p className="mt-2 text-center text-[12px] tracking-[0.18em] text-muted-foreground uppercase">
                  {joinWords(t.home.nextAfterToday, nextName)}
                </p>
              )}
            </>
          ) : showCatchUpBlock ? (
            <>
              <ul className="mt-3.5 flex flex-col gap-2">
                {catchUp.picks.map((pick) => (
                  <li key={pick.exerciseId} className="flex flex-col gap-0.5">
                    <div className="flex items-baseline justify-between gap-2.5">
                      <span className="flex min-w-0 items-baseline gap-1.5">
                        <span className="truncate text-sm font-semibold">
                          {pick.name}
                        </span>
                        {!pick.isMust && (
                          <span className="shrink-0 rounded-full border border-foreground/15 px-1.5 py-px text-[10px] tracking-[0.08em] text-muted-foreground">
                            {t.common.extraTag}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 font-display text-[15px] font-semibold tracking-[0.08em] text-muted-foreground">
                        {pick.targetSets} × {pick.repMin}–{pick.repMax}
                      </span>
                    </div>
                    {pick.reason && (
                      <span className="text-[11px] text-muted-foreground">
                        {t.muscles[pick.reason.muscle]}:{" "}
                        {joinWords(
                          formatOneDecimal(pick.reason.done),
                          t.home.catchUpReasonOf,
                          formatOneDecimal(pick.reason.planned),
                          t.home.catchUpReasonSuffix
                        )}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
              {/* Resumes the open catch-up session when there is one. */}
              <form action={startCatchUpSessionAction} className="mt-3.5">
                <button
                  type="submit"
                  className="flex h-[50px] w-full items-center justify-center gap-2.5 rounded-[12px] bg-primary text-primary-foreground transition-transform active:scale-[0.98]"
                >
                  <span className="font-display text-[19px] font-semibold tracking-[0.14em] uppercase">
                    {t.home.startWorkout}
                  </span>
                  <ArrowRight className="size-4" strokeWidth={2.6} />
                </button>
              </form>
              {/* Not under an open catch-up session: skipping would end the
                  round and leave that session behind. */}
              {!catchUp.openSessionId && (
                <div className="mt-2.5 text-center">
                  <SkipCatchUpButton />
                </div>
              )}
            </>
          ) : (
            nextDay && (
              <form action={startSessionAction} className="mt-3.5">
                <input type="hidden" name="dayId" value={nextDay.id} />
                <button
                  type="submit"
                  className="flex h-[50px] w-full items-center justify-center gap-2.5 rounded-[12px] bg-primary text-primary-foreground transition-transform active:scale-[0.98]"
                >
                  <span className="font-display text-[19px] font-semibold tracking-[0.14em] uppercase">
                    {t.home.startWorkout}
                  </span>
                  <ArrowRight className="size-4" strokeWidth={2.6} />
                </button>
              </form>
            )
          ))}

        {/* Off-plan workout — available after today's session too, but not on
            a rest day. Never touches the round. */}
        {!state.isRestDay && (
          <form action={startFreestyleSessionAction} className="mt-2.5">
            <button
              type="submit"
              className="flex h-[42px] w-full items-center justify-center gap-2 rounded-[12px] border border-input text-muted-foreground transition-transform active:scale-[0.98]"
            >
              <Shuffle className="size-[13px]" strokeWidth={2.4} />
              <span className="font-display text-[14px] font-semibold tracking-[0.14em] uppercase">
                {t.home.freestyleWorkout}
              </span>
            </button>
          </form>
        )}
      </section>

      {/* Coach's note */}
      {noteItems.length > 0 && (
        <section className="mx-[22px] mt-3.5 border-t border-foreground/10 pt-3.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[11px] tracking-[0.22em] text-muted-foreground uppercase">
              {t.home.coachNoteLabel}
            </span>
            <Link
              href={`/coach?ask=${encodeURIComponent(t.coach.analyzePrompt)}`}
              className="font-semibold text-[11px] tracking-[0.12em] text-primary uppercase"
            >
              {t.home.ask}
            </Link>
          </div>
          <ul className="mt-2.5 flex flex-col gap-[7px]">
            {noteItems.map((item) => (
              <li
                key={item.key}
                className="flex items-baseline justify-between gap-2.5"
              >
                <span className="text-sm font-semibold">{item.name}</span>
                <span
                  className={`font-display text-[15px] font-semibold tracking-[0.08em] uppercase ${
                    item.good ? "text-success" : "text-muted-foreground"
                  }`}
                >
                  {item.tag}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Ledger card */}
      {ledger && (
        <section className="mx-[22px] mt-3.5 rounded-[14px] bg-card px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <span className="shrink-0 font-semibold text-[11px] tracking-[0.22em] text-muted-foreground uppercase">
              {t.home.lastSession} ·{" "}
              {ledger.performedAt.toDateString() === new Date().toDateString()
                ? t.common.today
                : t.weekdaysShort[ledger.weekday]}
            </span>
            <span className="min-w-0 truncate font-semibold text-[11px] tracking-[0.12em] text-primary uppercase">
              {ledger.isCatchUp
                ? t.common.catchUp
                : shortDayName(ledger.dayName)}
            </span>
          </div>
          <div className="mt-2.5 grid grid-cols-3 gap-2.5">
            <Stat
              value={(ledger.volumeKg / 1000).toFixed(1)}
              unit=" t"
              label={t.home.volumeMoved}
            />
            <Stat
              value={ledger.durationMin != null ? String(ledger.durationMin) : "—"}
              unit={` ${t.home.minShort}`}
              label={t.home.duration}
            />
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="font-display text-[24px] font-bold leading-none text-success">
                {ledger.prCount}
                <span className="text-[14px]"> {t.home.prShort}</span>
              </span>
              <span className="truncate text-[9px] tracking-[0.14em] text-muted-foreground uppercase">
                {ledger.prDetail
                  ? `${ledger.prDetail.name} ${ledger.prDetail.isBodyweightPlus ? "+" : ""}${formatWeight(ledger.prDetail.weightKg)} ${t.session.kg} ×${ledger.prDetail.reps}`
                  : t.home.records}
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3">
            {/* Bodyweight 7d */}
            <div className="flex flex-col gap-1">
              <span className="text-[9px] tracking-[0.18em] text-muted-foreground uppercase">
                {t.home.bodyweight7d}
              </span>
              <div className="flex items-end justify-between gap-2">
                <span className="font-display text-[22px] font-bold leading-none">
                  {latestBw != null ? formatWeight(latestBw) : "—"}
                  <span className="text-[13px] text-muted-foreground"> kg</span>
                </span>
                {spark && (
                  <svg width="52" height="18" viewBox="0 0 52 18" fill="none">
                    <path
                      d={spark}
                      stroke="var(--primary)"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </div>
              {bwDelta != null && (
                <span
                  className={`text-[10px] ${bwGood ? "text-success" : "text-muted-foreground"}`}
                >
                  {bwDelta > 0 ? "+" : bwDelta < 0 ? "−" : ""}
                  {formatWeight(Math.abs(bwDelta))} kg {t.home.thisWeek}
                </span>
              )}
            </div>

            {/* Protein target */}
            <div className="flex flex-col gap-1">
              <span className="text-[9px] tracking-[0.18em] text-muted-foreground uppercase">
                {t.home.proteinTarget}
              </span>
              <span className="font-display text-[22px] font-bold leading-none">
                {nutrition.targets ? nutrition.targets.proteinG : "—"}
                <span className="text-[13px] text-muted-foreground"> g</span>
              </span>
              {nutrition.latestWeightKg != null && (
                <span className="text-[10px] text-muted-foreground">
                  {t.nutrition.goalLabels[goal]} · {t.home.proteinBasis}{" "}
                  {formatWeight(nutrition.latestWeightKg)} kg
                </span>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Round rail */}
      <section className="mt-5">
        <div className="flex items-center justify-between px-[22px]">
          <span className="font-semibold text-[11px] tracking-[0.22em] text-muted-foreground uppercase">
            {t.home.thisRound}
          </span>
          <span className="font-display text-[15px] font-semibold tracking-[0.1em]">
            {progress.done}{" "}
            <span className="text-muted-foreground">
              / {progress.total} {t.home.roundDone.toUpperCase()}
            </span>
          </span>
        </div>
        <div className="mt-2.5 flex gap-2 overflow-x-auto px-[22px] pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {days.map((day, i) => (
            <RoundDayCard
              key={day.id}
              dayId={day.id}
              dayName={day.name}
              position={i + 1}
              isNext={day.id === nextDay?.id}
              isDone={state.doneDayIds.has(day.id)}
              disabled={state.isRestDay}
              nextName={nextName}
              trainedToday={state.trainedToday}
              exerciseCount={counts.get(day.id) ?? 0}
            />
          ))}
          {showCatchUpCard && (
            <CatchUpCard
              position={days.length + 1}
              isNext={catchUpIsNext}
              isDone={catchUp.status === "done"}
              disabled={state.isRestDay}
              nextName={nextName}
              trainedToday={state.trainedToday}
              pickCount={catchUp.picks.length}
              hasOpenSession={catchUp.openSessionId !== null}
            />
          )}
        </div>

        {state.doneDayIds.size > 0 && (
          <div className="mt-3 px-[22px] text-center">
            <NewRoundButton />
          </div>
        )}

        {/* Entry to the program editor — the rail shows the round, this opens
            the full split (otherwise /program has no navigation path). */}
        <div className="mt-3.5 px-[22px] text-center">
          <Link
            href="/program"
            className="inline-block font-semibold text-[11px] tracking-[0.12em] text-primary uppercase"
          >
            {t.home.viewFullProgram}
          </Link>
        </div>
      </section>
    </div>
  );
}

/** One ledger headline stat: a condensed value with a small unit + caption. */
function Stat({
  value,
  unit,
  label,
}: {
  value: string;
  unit: string;
  label: string;
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <span className="font-display text-[24px] font-bold leading-none">
        {value}
        <span className="text-[14px] text-muted-foreground">{unit}</span>
      </span>
      <span className="text-[9px] tracking-[0.14em] text-muted-foreground uppercase">
        {label}
      </span>
    </div>
  );
}
