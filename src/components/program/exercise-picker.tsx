"use client";

import { useState, useTransition } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Plus, X } from "lucide-react";
import {
  addExerciseToDayAction,
  createExerciseAction,
} from "@/app/actions";
import { restSecondsFor } from "@/lib/progression";
import { catalogSuggestions, type CatalogEntry } from "@/lib/exercise-catalog";
import { useT } from "@/components/i18n/i18n-provider";
import type { Exercise, ExerciseType } from "@/db/schema";

// New exercises are added with a sensible default prescription; the user tunes
// sets/reps inline afterwards.
const DEFAULT_RX = { targetSets: 3, repMin: 8, repMax: 12 };

/**
 * What the picker knows about the chosen exercise. Handed to `onPick` so a
 * caller can render it straight away — the exercise may have been created a
 * moment ago (from the catalog or by hand) and so be absent from `library`.
 */
export type PickedExercise = {
  name: string;
  type: ExerciseType;
  isBodyweightPlus: boolean;
  defaultRestSeconds: number;
};

export function ExercisePicker({
  dayId,
  library,
  existingIds,
  onDone,
  onPick,
  title,
  leftovers = [],
}: {
  dayId?: string;
  library: Exercise[];
  existingIds: Set<string>;
  onDone: () => void;
  /** When set, selection is handed to the caller instead of adding to dayId. */
  onPick?: (exerciseId: string, meta: PickedExercise) => Promise<void> | void;
  /** Header label; defaults to "Add exercise". */
  title?: string;
  /**
   * Catch-up sessions: the round's remaining leftovers, listed first under
   * their own heading and left out of the library list below.
   */
  leftovers?: Exercise[];
}) {
  const t = useT();
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<ExerciseType>("compound");
  const [newPlus, setNewPlus] = useState(false);
  const [pending, startTransition] = useTransition();

  const q = query.trim().toLowerCase();
  const matches = (e: Exercise) =>
    !existingIds.has(e.id) && e.name.toLowerCase().includes(q);
  const leftoverOptions = leftovers.filter(matches);
  const leftoverIds = new Set(leftovers.map((e) => e.id));
  const options = library.filter((e) => !leftoverIds.has(e.id) && matches(e));
  // Common movements/machines you haven't added yet — picking one creates the
  // library exercise and adds it in a single tap, so the library only grows
  // with what's actually trained.
  const suggestions = catalogSuggestions(
    query,
    library.map((e) => e.name)
  );

  const finish = async (exerciseId: string, meta: PickedExercise) => {
    if (onPick) await onPick(exerciseId, meta);
    else if (dayId)
      await addExerciseToDayAction({ dayId, exerciseId, ...DEFAULT_RX });
    onDone();
  };

  const add = (e: Exercise) => {
    startTransition(() =>
      finish(e.id, {
        name: e.name,
        type: e.type,
        isBodyweightPlus: e.isBodyweightPlus,
        defaultRestSeconds: e.defaultRestSeconds,
      })
    );
  };

  /** Create a library exercise from `meta`, then hand it to the caller. */
  const createThenFinish = (meta: PickedExercise) => {
    if (pending) return;
    startTransition(async () => {
      const id = await createExerciseAction(meta);
      await finish(id, meta);
    });
  };

  const createAndAdd = () => {
    const name = newName.trim();
    if (!name) return;
    createThenFinish({
      name,
      type: newType,
      isBodyweightPlus: newPlus,
      defaultRestSeconds: restSecondsFor(newType),
    });
  };

  /** Same path as createAndAdd, with the catalog entry's details prefilled. */
  const addFromCatalog = (entry: CatalogEntry) => {
    createThenFinish({
      name: entry.name,
      type: entry.type,
      isBodyweightPlus: entry.isBodyweightPlus ?? false,
      defaultRestSeconds: restSecondsFor(entry.type),
    });
  };

  return (
    <div className="mt-2 rounded-xl border border-border bg-background/60 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {title ?? t.program.addExercise}
        </span>
        <button
          type="button"
          aria-label={t.program.close}
          onClick={onDone}
          className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      {creating ? (
        <div className="flex flex-col gap-2">
          <Input
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t.program.exerciseName}
            className="h-9"
          />
          <div className="flex gap-1.5">
            {(["compound", "isolation"] as const).map((type) => (
              <Button
                key={type}
                type="button"
                size="sm"
                variant={newType === type ? "default" : "outline"}
                onClick={() => setNewType(type)}
                className="flex-1"
              >
                {t.exerciseTypes[type]}
              </Button>
            ))}
          </div>
          <label className="flex items-start gap-2 rounded-lg bg-muted/40 px-2.5 py-2">
            <input
              type="checkbox"
              checked={newPlus}
              onChange={(e) => setNewPlus(e.target.checked)}
              className="mt-0.5 size-4 accent-[var(--primary)]"
            />
            <span className="flex flex-col">
              <span className="text-sm">{t.program.bodyweightPlus}</span>
              <span className="text-xs text-muted-foreground">
                {t.program.bodyweightPlusHint}
              </span>
            </span>
          </label>
          <div className="flex gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => setCreating(false)}
              className="flex-1"
            >
              {t.program.back}
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={createAndAdd}
              disabled={pending || newName.trim().length === 0}
              className="flex-1"
            >
              {t.program.createAndAdd}
            </Button>
          </div>
        </div>
      ) : (
        <>
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.program.searchLibrary}
            className="mb-2 h-9"
          />
          <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
            {leftoverOptions.length > 0 && (
              <>
                <li className="px-1 pt-0.5 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                  {t.session.leftoversHeading}
                </li>
                {leftoverOptions.map((e) => (
                  <li key={e.id}>
                    <LibraryOption
                      exercise={e}
                      disabled={pending}
                      onClick={() => add(e)}
                    />
                  </li>
                ))}
                {/* The library follows, set apart by a rule. */}
                {options.length > 0 && (
                  <li aria-hidden className="mx-1 my-1 border-t border-border" />
                )}
              </>
            )}
            {options.map((e) => (
              <li key={e.id}>
                <LibraryOption
                  exercise={e}
                  disabled={pending}
                  onClick={() => add(e)}
                />
              </li>
            ))}
            {leftoverOptions.length === 0 &&
              options.length === 0 &&
              suggestions.length === 0 && (
              <li className="px-1 py-2 text-center text-xs text-muted-foreground">
                {t.program.noMatching}
              </li>
            )}

            {suggestions.length > 0 && (
              <>
                <li className="mt-1 px-1 pt-1.5 text-[0.65rem] font-medium tracking-wide text-muted-foreground uppercase">
                  {t.program.fromCatalog}
                </li>
                {suggestions.map((entry) => (
                  <li key={entry.name}>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => addFromCatalog(entry)}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <Plus className="size-3 shrink-0 text-muted-foreground" />
                        <span className="truncate">{entry.name}</span>
                      </span>
                      <span className="ml-2 shrink-0 text-xs text-muted-foreground">
                        {t.exerciseTypes[entry.type]}
                      </span>
                    </button>
                  </li>
                ))}
              </>
            )}
          </ul>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setCreating(true);
              setNewName(query);
            }}
            className="mt-2 w-full gap-1"
          >
            <Plus className="size-3.5" />
            {t.program.newExercise}
          </Button>
        </>
      )}
    </div>
  );
}

function LibraryOption({
  exercise,
  disabled,
  onClick,
}: {
  exercise: Exercise;
  disabled: boolean;
  onClick: () => void;
}) {
  const t = useT();
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted disabled:opacity-50"
    >
      <span className="truncate">{exercise.name}</span>
      <span className="ml-2 shrink-0 text-xs text-muted-foreground">
        {t.exerciseTypes[exercise.type]}
      </span>
    </button>
  );
}
