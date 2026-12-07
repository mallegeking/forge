"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  ChevronDown,
  Copy,
  ChevronLeft,
  ChevronUp,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Check,
  Minus,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/components/i18n/i18n-provider";
import { ExercisePicker } from "@/components/program/exercise-picker";
import type { DayExercise } from "@/lib/queries";
import type { Program, ProgramDay, Exercise, ExerciseType } from "@/db/schema";
import { MUSCLES, parseMuscle, parseSecondaryMuscles, type Muscle } from "@/lib/muscles";
import { catchUpSizeOf, MAX_CATCHUP_SIZE, MIN_CATCHUP_SIZE } from "@/lib/catchup";
import {
  updatePrescriptionAction,
  setPrescriptionExtraAction,
  removePrescriptionAction,
  reorderPrescriptionAction,
  swapPrescriptionExerciseAction,
  updateExerciseAction,
  addProgramDayAction,
  renameDayAction,
  reorderDayAction,
  removeDayAction,
  renameProgramAction,
  createProgramAction,
  duplicateProgramAction,
  archiveProgramAction,
  restoreProgramAction,
  setActiveProgramAction,
  setCatchUpSettingsAction,
} from "@/app/actions";

export type DayBlock = { day: ProgramDay; exercises: DayExercise[] };

export function ProgramEditor({
  program,
  programs,
  days,
  library,
  nextDayId,
}: {
  program: Program;
  programs: Program[];
  /** In plan order. */
  days: DayBlock[];
  library: Exercise[];
  /** The round's next day, which starts expanded; null for none. */
  nextDayId: string | null;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [switching, setSwitching] = useState(false);

  return (
    <div className="-mx-4 -mt-5 animate-[fadeIn_0.3s_ease] px-[22px] pb-2">
      {/* Header: back · PROGRAM wordmark + plan chip · EDIT pill */}
      <header className="-mx-[22px] flex items-center justify-between px-[22px] pt-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link
            href="/"
            aria-label={t.common.back}
            className="-m-1.5 shrink-0 p-1.5 text-muted-foreground"
          >
            <ChevronLeft className="size-[18px]" strokeWidth={2.2} />
          </Link>
          <div className="flex min-w-0 flex-col">
            <span className="font-display text-[17px] font-bold leading-none tracking-[0.14em] uppercase">
              {t.program.title}
            </span>
            {/* The caption doubles as the plan switcher — switching a plan
                shouldn't require entering edit mode. */}
            <button
              type="button"
              aria-label={t.program.switchPlan}
              aria-expanded={switching}
              onClick={() => setSwitching((s) => !s)}
              className="mt-1 flex min-w-0 items-center gap-1 text-[10px] tracking-[0.16em] text-muted-foreground uppercase"
            >
              <span className="truncate">
                {days.length}
                {t.program.daySplit} · {program.name}
              </span>
              <ChevronDown
                className={`size-3 shrink-0 transition-transform ${switching ? "rotate-180" : ""}`}
              />
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setEditing((e) => !e)}
          className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-[7px] ${
            editing
              ? "bg-primary text-primary-foreground"
              : "border border-input text-foreground"
          }`}
        >
          {editing ? (
            <Check className="size-3" strokeWidth={2.2} />
          ) : (
            <Pencil className="size-3" strokeWidth={2.2} />
          )}
          <span className="font-display text-[13px] font-semibold tracking-[0.14em] uppercase">
            {editing ? t.program.done : t.program.edit}
          </span>
        </button>
      </header>

      <div className="pt-[18px]">
        {switching && (
          <PlanSwitcher
            programs={programs}
            activeId={program.id}
            onSwitched={() => setSwitching(false)}
          />
        )}

        {editing && <ProgramManager program={program} programs={programs} />}

        {editing ? (
          <div className="flex flex-col gap-4">
            {days.map(({ day, exercises }, i) => (
              <EditableDay
                key={day.id}
                day={day}
                exercises={exercises}
                library={library}
                isFirst={i === 0}
                isLast={i === days.length - 1}
              />
            ))}
            <AddDay programId={program.id} />
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <CollapsibleDays days={days} nextDayId={nextDayId} />
            {/* Adding from view mode flips into edit so the day can be named. */}
            <AddDay programId={program.id} onAdded={() => setEditing(true)} />
          </div>
        )}
      </div>
    </div>
  );
}

// --- View mode: collapsible day rows ----------------------------------------

function CollapsibleDays({
  days,
  nextDayId,
}: {
  days: DayBlock[];
  nextDayId: string | null;
}) {
  const t = useT();
  // The round's next day starts expanded — it's the one you came to check.
  const [openIds, setOpenIds] = useState<Set<string>>(
    () => new Set(nextDayId ? [nextDayId] : [])
  );

  const toggle = (id: string) =>
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-2">
      {days.map(({ day, exercises }, i) => {
        const open = openIds.has(day.id);
        return (
          <div
            key={day.id}
            className={`rounded-[14px] bg-card ${
              open ? "border border-primary/35 px-4 pt-3 pb-1.5" : "px-4 py-3"
            }`}
          >
            <button
              type="button"
              onClick={() => toggle(day.id)}
              aria-expanded={open}
              className="flex w-full items-center justify-between gap-2.5"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span
                  className={`w-[30px] shrink-0 text-left text-[10px] tracking-[0.18em] uppercase ${
                    open ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="truncate font-display text-[19px] font-semibold tracking-[0.06em] uppercase">
                  {day.name}
                </span>
              </span>
              <span className="flex shrink-0 items-center gap-2.5">
                {!open && (
                  <span className="text-[11px] text-muted-foreground">
                    {exercises.length}{" "}
                    {exercises.length === 1 ? t.home.exercise : t.home.exercises}
                  </span>
                )}
                {open ? (
                  <ChevronUp className="size-[13px] text-muted-foreground" strokeWidth={2.4} />
                ) : (
                  <ChevronDown className="size-[13px] text-muted-foreground" strokeWidth={2.4} />
                )}
              </span>
            </button>

            {open && (
              <ul className="mt-2.5 flex flex-col">
                {exercises.map((ex, i) => (
                  <li
                    key={ex.prescriptionId}
                    className={`flex items-center justify-between gap-2.5 py-2 ${
                      i < exercises.length - 1
                        ? "border-b border-foreground/[0.06]"
                        : ""
                    }`}
                  >
                    <Link
                      href={`/exercises/${ex.exerciseId}`}
                      className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium hover:text-primary"
                    >
                      {ex.injuryNote && (
                        <AlertTriangle className="size-3.5 shrink-0 text-destructive" />
                      )}
                      <span className="truncate">{ex.name}</span>
                      {ex.isExtra && <ExtraTag />}
                    </Link>
                    <span className="shrink-0 font-display text-[14px] font-semibold tracking-[0.08em] text-muted-foreground">
                      {ex.targetSets} × {ex.repMin}–{ex.repMax}
                    </span>
                  </li>
                ))}
                {exercises.length === 0 && (
                  <li className="py-2 text-[13px] text-muted-foreground">
                    {t.program.noExercises}
                  </li>
                )}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Marks an extra (skippable) exercise in view mode; musts carry nothing. */
function ExtraTag() {
  const t = useT();
  return (
    <span className="shrink-0 rounded-full border border-foreground/15 px-1.5 py-px text-[10px] tracking-[0.08em] text-muted-foreground">
      {t.common.extraTag}
    </span>
  );
}

// --- Program manager (switch / create / rename / archive) ------------------

/**
 * The fast path: tap a plan to make it active. Deliberately switch-only —
 * creating, renaming, duplicating and archiving live in ProgramManager under
 * EDIT, so falling back to another plan stays two taps.
 */
function PlanSwitcher({
  programs,
  activeId,
  onSwitched,
}: {
  programs: Program[];
  activeId: string;
  onSwitched: () => void;
}) {
  const t = useT();
  const [, startTransition] = useTransition();

  return (
    <Card className="mb-4 gap-1 p-2">
      {programs.map((p) => {
        const isActive = p.id === activeId;
        return (
          <button
            key={p.id}
            type="button"
            disabled={isActive}
            onClick={() =>
              startTransition(async () => {
                await setActiveProgramAction({ id: p.id });
                onSwitched();
              })
            }
            className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-sm ${
              isActive ? "bg-primary/10" : "hover:bg-muted"
            }`}
          >
            <span className="truncate">{p.name}</span>
            {isActive ? (
              <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[0.65rem] font-medium text-primary">
                {t.program.active}
              </span>
            ) : (
              p.archivedAt && (
                <span className="shrink-0 text-[0.65rem] text-muted-foreground">
                  {t.program.archived}
                </span>
              )
            )}
          </button>
        );
      })}
    </Card>
  );
}

function ProgramManager({
  program,
  programs,
}: {
  program: Program;
  programs: Program[];
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [, startTransition] = useTransition();

  const run = (fn: () => Promise<unknown>) => startTransition(() => void fn());

  return (
    <Card className="mb-4 gap-0 py-3">
      <div className="flex items-center gap-2 px-3">
        <Input
          defaultValue={program.name}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== program.name)
              run(() => renameProgramAction({ id: program.id, name }));
          }}
          className="h-9 flex-1 font-medium"
          aria-label={t.program.programName}
        />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setOpen((o) => !o)}
          className="gap-1"
        >
          {t.program.programs}
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </Button>
      </div>

      {/* Keyed by plan: switching plans in edit mode starts from its values. */}
      <CatchUpSettings key={program.id} program={program} />

      {open && (
        <div className="mt-2 flex flex-col gap-1.5 px-3 pb-1">
          {programs.map((p) => (
            <div
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-lg bg-muted/40 px-2.5 py-1.5 text-sm"
            >
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{p.name}</span>
                {p.isActive && (
                  <span className="shrink-0 rounded-full bg-primary/15 px-2 py-0.5 text-[0.65rem] font-medium text-primary">
                    {t.program.active}
                  </span>
                )}
                {p.archivedAt && (
                  <span className="shrink-0 text-[0.65rem] text-muted-foreground">
                    {t.program.archived}
                  </span>
                )}
              </span>
              <span className="flex shrink-0 gap-1">
                {!p.isActive && (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => run(() => setActiveProgramAction({ id: p.id }))}
                  >
                    {t.program.activate}
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`${t.program.duplicateProgram}: ${p.name}`}
                  onClick={() =>
                    run(() =>
                      duplicateProgramAction({
                        id: p.id,
                        name: `${p.name} (${t.program.copySuffix})`,
                      })
                    )
                  }
                >
                  <Copy className="size-3.5" />
                </Button>
                {p.archivedAt ? (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={t.program.restoreProgram}
                    onClick={() => run(() => restoreProgramAction({ id: p.id }))}
                  >
                    <RotateCcw className="size-3.5" />
                  </Button>
                ) : (
                  !p.isActive && (
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t.program.archiveProgram}
                      onClick={() => run(() => archiveProgramAction({ id: p.id }))}
                    >
                      <Archive className="size-3.5" />
                    </Button>
                  )
                )}
              </span>
            </div>
          ))}

          {creating ? (
            <div className="flex gap-1.5 pt-1">
              <Input
                autoFocus
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={t.program.newProgramName}
                className="h-8 flex-1"
              />
              <Button
                size="sm"
                onClick={() => {
                  const name = newName.trim();
                  if (!name) return;
                  run(async () => {
                    await createProgramAction({ name });
                  });
                  setNewName("");
                  setCreating(false);
                }}
              >
                {t.program.create}
              </Button>
            </div>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setCreating(true)}
              className="mt-1 w-full gap-1"
            >
              <Plus className="size-3.5" />
              {t.program.newProgram}
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}

/**
 * The plan's catch-up switch and, while it is on, its size. Stored nulls read
 * as on and the default size.
 */
function CatchUpSettings({ program }: { program: Program }) {
  const t = useT();
  const [enabled, setEnabled] = useState(program.catchUpEnabled !== false);
  const [size, setSize] = useState(catchUpSizeOf(program.catchUpSize));
  const [, startTransition] = useTransition();
  const run = (fn: () => Promise<unknown>) => startTransition(() => void fn());

  const step = (delta: number) => {
    const next = catchUpSizeOf(size + delta);
    if (next === size) return;
    setSize(next);
    run(() => setCatchUpSettingsAction({ programId: program.id, size: next }));
  };

  return (
    <div className="mx-3 mt-2 flex flex-col gap-2 rounded-lg bg-muted/40 px-2.5 py-2">
      <label className="flex items-start gap-2">
        <input
          type="checkbox"
          role="switch"
          checked={enabled}
          onChange={(e) => {
            const on = e.target.checked;
            setEnabled(on);
            run(() => setCatchUpSettingsAction({ programId: program.id, enabled: on }));
          }}
          className="mt-0.5 size-4 accent-[var(--primary)]"
        />
        <span className="flex flex-col">
          <span className="text-sm">{t.program.catchUpDay}</span>
          <span className="text-xs text-muted-foreground">{t.program.catchUpHint}</span>
        </span>
      </label>

      {enabled && (
        <div className="flex items-center justify-between gap-2 pl-6">
          <span className="text-sm">{t.program.catchUpSize}</span>
          <span className="flex items-center gap-2">
            <button
              type="button"
              aria-label={`${t.session.decrease} ${t.program.catchUpSize}`}
              disabled={size <= MIN_CATCHUP_SIZE}
              onClick={() => step(-1)}
              className="flex size-8 items-center justify-center rounded-[9px] bg-foreground/[0.07] active:bg-foreground/[0.16] disabled:opacity-30"
            >
              <Minus className="size-3.5" strokeWidth={2.4} />
            </button>
            <span className="w-6 text-center font-display text-[20px] font-bold tabular-nums"
            >
              {size}
            </span>
            <button
              type="button"
              aria-label={`${t.session.increase} ${t.program.catchUpSize}`}
              disabled={size >= MAX_CATCHUP_SIZE}
              onClick={() => step(1)}
              className="flex size-8 items-center justify-center rounded-[9px] bg-foreground/[0.07] active:bg-foreground/[0.16] disabled:opacity-30"
            >
              <Plus className="size-3.5" strokeWidth={2.4} />
            </button>
          </span>
        </div>
      )}
    </div>
  );
}

// --- Editable day ----------------------------------------------------------

function EditableDay({
  day,
  exercises,
  library,
  isFirst,
  isLast,
}: {
  day: ProgramDay;
  exercises: DayExercise[];
  library: Exercise[];
  isFirst: boolean;
  isLast: boolean;
}) {
  const t = useT();
  const [picking, setPicking] = useState(false);
  const [, startTransition] = useTransition();
  const run = (fn: () => Promise<unknown>) => startTransition(() => void fn());
  const existingIds = new Set(exercises.map((e) => e.exerciseId));

  return (
    <Card className="gap-2 py-4">
      <div className="flex items-center gap-2 px-4">
        <div className="flex flex-col">
          <button
            type="button"
            aria-label={t.program.moveDayUp}
            disabled={isFirst}
            onClick={() => run(() => reorderDayAction({ id: day.id, direction: "up" }))}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t.program.moveDayDown}
            disabled={isLast}
            onClick={() => run(() => reorderDayAction({ id: day.id, direction: "down" }))}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            <ChevronDown className="size-3.5" />
          </button>
        </div>
        <Input
          defaultValue={day.name}
          onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== day.name)
              run(() => renameDayAction({ id: day.id, name }));
          }}
          className="h-9 flex-1 font-medium"
          aria-label={t.program.dayName}
        />
      </div>

      <ul className="flex flex-col">
        {exercises.map((ex, i) => (
          <PrescriptionRow
            key={ex.prescriptionId}
            rx={ex}
            isFirst={i === 0}
            isLast={i === exercises.length - 1}
            library={library}
            existingIds={existingIds}
          />
        ))}
      </ul>

      {picking ? (
        <div className="px-4">
          <ExercisePicker
            dayId={day.id}
            library={library}
            existingIds={existingIds}
            onDone={() => setPicking(false)}
          />
        </div>
      ) : (
        <div className="flex items-center justify-between px-4">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPicking(true)}
            className="gap-1"
          >
            <Plus className="size-3.5" />
            {t.program.addExercise}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (
                confirm(
                  `${t.program.confirmRemoveDay} "${day.name}" ${t.program.confirmRemoveDaySuffix}`,
                )
              )
                run(() => removeDayAction({ id: day.id }));
            }}
            className="gap-1 text-destructive hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
            {t.program.removeDay}
          </Button>
        </div>
      )}
    </Card>
  );
}

function PrescriptionRow({
  rx,
  isFirst,
  isLast,
  library,
  existingIds,
}: {
  rx: DayExercise;
  isFirst: boolean;
  isLast: boolean;
  library: Exercise[];
  existingIds: Set<string>;
}) {
  const t = useT();
  const [sets, setSets] = useState(rx.targetSets);
  const [lo, setLo] = useState(rx.repMin);
  const [hi, setHi] = useState(rx.repMax);
  const [expanded, setExpanded] = useState(false);
  const [isExtra, setIsExtra] = useState(rx.isExtra);
  const [, startTransition] = useTransition();
  // Tags come with the library row; the marker clears once a save revalidates it.
  const tags = library.find((e) => e.id === rx.exerciseId);
  const primary = parseMuscle(tags?.primaryMuscle ?? null);

  const toggleExtra = () => {
    const next = !isExtra;
    setIsExtra(next);
    startTransition(
      () => void setPrescriptionExtraAction({ id: rx.prescriptionId, isExtra: next })
    );
  };

  const commit = () => {
    const targetSets = Math.max(1, sets || 1);
    const repMin = Math.max(1, lo || 1);
    const repMax = Math.max(repMin, hi || repMin);
    setSets(targetSets);
    setLo(repMin);
    setHi(repMax);
    startTransition(() =>
      void updatePrescriptionAction({ id: rx.prescriptionId, targetSets, repMin, repMax })
    );
  };

  const move = (direction: "up" | "down") =>
    startTransition(() => void reorderPrescriptionAction({ id: rx.prescriptionId, direction }));

  return (
    <li className="border-b border-border/60 last:border-b-0">
      <div className="flex items-center gap-2 px-4 py-2">
        <div className="flex flex-col">
          <button
            type="button"
            aria-label={t.program.moveUp}
            disabled={isFirst}
            onClick={() => move("up")}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            <ChevronUp className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={t.program.moveDown}
            disabled={isLast}
            onClick={() => move("down")}
            className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            <ChevronDown className="size-3.5" />
          </button>
        </div>

        <div className="flex min-w-0 flex-1 flex-col items-start gap-1">
          <button
            type="button"
            aria-label={`${t.program.editExercise}: ${rx.name}`}
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            className="flex w-full min-w-0 items-center gap-1.5 text-left text-sm"
          >
            <span className={`truncate ${expanded ? "text-primary" : ""}`}>{rx.name}</span>
            <Pencil className="size-3 shrink-0 text-muted-foreground" />
          </button>
          <div className="flex flex-wrap items-center gap-1">
            {/* One tap flips the slot between must and extra. */}
            <button
              type="button"
              aria-label={`${isExtra ? t.program.extra : t.program.must}: ${rx.name}`}
              aria-pressed={isExtra}
              onClick={toggleExtra}
              className={`rounded-[7px] px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.08em] uppercase transition-colors ${
                isExtra
                  ? "bg-foreground/[0.07] text-muted-foreground active:bg-foreground/[0.16]"
                  : "bg-primary text-primary-foreground"
              }`}
            >
              {isExtra ? t.program.extra : t.program.must}
            </button>
            {primary === null && (
              <button
                type="button"
                aria-label={`${t.program.noMuscleSet}: ${rx.name}`}
                onClick={() => setExpanded(true)}
                className="flex items-center gap-1 rounded-[7px] px-1 py-0.5 text-[10px] text-destructive"
              >
                <AlertTriangle className="size-3 shrink-0" />
                {t.program.noMuscleSet}
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 tabular-nums">
          <NumberCell value={sets} onChange={setSets} onCommit={commit} label={t.program.setsLabel} />
          <span className="text-muted-foreground">×</span>
          <NumberCell value={lo} onChange={setLo} onCommit={commit} label={t.program.minRepsLabel} />
          <span className="text-muted-foreground">–</span>
          <NumberCell value={hi} onChange={setHi} onCommit={commit} label={t.program.maxRepsLabel} />
        </div>

        <button
          type="button"
          aria-label={`${t.program.remove} ${rx.name}`}
          onClick={() =>
            startTransition(() => void removePrescriptionAction({ id: rx.prescriptionId }))
          }
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
        >
          <Trash2 className="size-4" />
        </button>
      </div>

      {expanded && (
        <ExerciseEditPanel
          key={rx.exerciseId}
          rx={rx}
          primaryMuscle={primary}
          secondaryMuscles={parseSecondaryMuscles(tags?.secondaryMuscles ?? null)}
          library={library}
          existingIds={existingIds}
          onClose={() => setExpanded(false)}
        />
      )}
    </li>
  );
}

/**
 * Inline editor for the library exercise behind a prescription, plus a swap
 * flow that re-points the slot at a different exercise (keeping sets/reps and
 * position — logged history stays with the old exercise).
 */
function ExerciseEditPanel({
  rx,
  primaryMuscle,
  secondaryMuscles,
  library,
  existingIds,
  onClose,
}: {
  rx: DayExercise;
  primaryMuscle: Muscle | null;
  secondaryMuscles: Muscle[];
  library: Exercise[];
  existingIds: Set<string>;
  onClose: () => void;
}) {
  const t = useT();
  const [type, setType] = useState<ExerciseType>(rx.type);
  const [plus, setPlus] = useState(rx.isBodyweightPlus);
  const [primary, setPrimary] = useState(primaryMuscle);
  const [secondary, setSecondary] = useState(() => new Set(secondaryMuscles));
  const [swapping, setSwapping] = useState(false);
  const [, startTransition] = useTransition();
  const run = (fn: () => Promise<unknown>) => startTransition(() => void fn());

  const changePrimary = (next: Muscle | null) => {
    setPrimary(next);
    // The server drops the primary from the secondaries; mirror it here.
    if (next && secondary.has(next)) {
      const rest = new Set(secondary);
      rest.delete(next);
      setSecondary(rest);
    }
    run(() => updateExerciseAction({ id: rx.exerciseId, primaryMuscle: next }));
  };

  const toggleSecondary = (muscle: Muscle) => {
    const next = new Set(secondary);
    if (next.has(muscle)) next.delete(muscle);
    else next.add(muscle);
    setSecondary(next);
    run(() =>
      updateExerciseAction({
        id: rx.exerciseId,
        secondaryMuscles: MUSCLES.filter((m) => next.has(m)),
      })
    );
  };

  return (
    <div className="mx-4 mb-2.5 flex flex-col gap-2 rounded-xl border border-border bg-background/60 p-3">
      <Input
        defaultValue={rx.name}
        aria-label={t.program.exerciseName}
        onBlur={(e) => {
          const name = e.target.value.trim();
          if (name && name !== rx.name)
            run(() => updateExerciseAction({ id: rx.exerciseId, name }));
        }}
        className="h-9"
      />

      <div className="flex gap-1.5">
        {(["compound", "isolation"] as const).map((option) => (
          <Button
            key={option}
            type="button"
            size="sm"
            variant={type === option ? "default" : "outline"}
            onClick={() => {
              if (option === type) return;
              setType(option);
              run(() => updateExerciseAction({ id: rx.exerciseId, type: option }));
            }}
            className="flex-1"
          >
            {t.exerciseTypes[option]}
          </Button>
        ))}
      </div>

      <label className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-2">
        <input
          type="checkbox"
          checked={plus}
          onChange={(e) => {
            setPlus(e.target.checked);
            run(() =>
              updateExerciseAction({ id: rx.exerciseId, isBodyweightPlus: e.target.checked })
            );
          }}
          className="mt-0.5 size-4 accent-[var(--primary)]"
        />
        <span className="flex flex-col">
          <span className="text-sm">{t.program.bodyweightPlus}</span>
          <span className="text-xs text-muted-foreground">
            {t.program.bodyweightPlusHint}
          </span>
        </span>
      </label>

      <label className="flex items-center justify-between gap-2">
        <span className="text-sm">{t.program.primaryMuscle}</span>
        <select
          value={primary ?? ""}
          onChange={(e) => changePrimary(parseMuscle(e.target.value))}
          className="h-9 rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring dark:bg-input/30"
        >
          <option value="">{t.program.muscleNotSet}</option>
          {MUSCLES.map((m) => (
            <option key={m} value={m}>
              {t.muscles[m]}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm">{t.program.secondaryMuscles}</span>
        <div className="flex flex-wrap gap-1">
          {MUSCLES.map((m) => {
            const on = secondary.has(m);
            return (
              <button
                key={m}
                type="button"
                aria-pressed={on}
                disabled={m === primary}
                onClick={() => toggleSecondary(m)}
                className={`rounded-[7px] px-1.5 py-0.5 text-[11px] font-semibold transition-colors disabled:opacity-30 ${
                  on
                    ? "bg-primary text-primary-foreground"
                    : "bg-foreground/[0.07] text-muted-foreground active:bg-foreground/[0.16]"
                }`}
              >
                {t.muscles[m]}
              </button>
            );
          })}
        </div>
      </div>

      <Input
        defaultValue={rx.injuryNote ?? ""}
        placeholder={t.program.injuryNotePlaceholder}
        aria-label={t.program.injuryNotePlaceholder}
        onBlur={(e) => {
          const note = e.target.value.trim();
          if (note !== (rx.injuryNote ?? ""))
            run(() => updateExerciseAction({ id: rx.exerciseId, injuryNote: note || null }));
        }}
        className="h-9"
      />

      <p className="text-xs text-muted-foreground">{t.program.editExerciseHint}</p>

      {swapping ? (
        <ExercisePicker
          library={library}
          existingIds={existingIds}
          title={t.program.swapExercise}
          onDone={() => setSwapping(false)}
          onPick={async (exerciseId) => {
            await swapPrescriptionExerciseAction({ id: rx.prescriptionId, exerciseId });
            onClose();
          }}
        />
      ) : (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setSwapping(true)}
          className="gap-1"
        >
          <ArrowLeftRight className="size-3.5" />
          {t.program.swapExercise}
        </Button>
      )}
    </div>
  );
}

function NumberCell({
  value,
  onChange,
  onCommit,
  label,
}: {
  value: number;
  onChange: (v: number) => void;
  onCommit: () => void;
  label: string;
}) {
  return (
    <input
      type="number"
      inputMode="numeric"
      min={1}
      aria-label={label}
      value={Number.isNaN(value) ? "" : value}
      onChange={(e) => onChange(parseInt(e.target.value, 10))}
      onBlur={onCommit}
      className="h-8 w-11 rounded-lg border border-input bg-transparent text-center text-sm outline-none focus-visible:border-ring"
    />
  );
}

// --- Add day ---------------------------------------------------------------

function AddDay({
  programId,
  onAdded,
}: {
  programId: string;
  onAdded?: () => void;
}) {
  const t = useT();
  const [, startTransition] = useTransition();
  return (
    <button
      type="button"
      onClick={() => {
        startTransition(() =>
          void addProgramDayAction({ programId, name: t.program.newDay })
        );
        onAdded?.();
      }}
      className="flex h-12 w-full items-center justify-center gap-2 rounded-[13px] border-[1.5px] border-dashed border-foreground/20 text-muted-foreground"
    >
      <Plus className="size-3.5" strokeWidth={2.4} />
      <span className="font-display text-[15px] font-semibold tracking-[0.14em] uppercase">
        {t.program.addTrainingDay}
      </span>
    </button>
  );
}
