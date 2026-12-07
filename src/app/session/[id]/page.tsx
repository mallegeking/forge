import { notFound } from "next/navigation";
import {
  getSessionView,
  getProgramDayCounts,
  getExerciseLibrary,
} from "@/lib/queries";
import { getRoundLeftovers, getRoundState } from "@/lib/round";
import { progressAfterSession } from "@/lib/rotation";
import { SessionView } from "@/components/session/session-view";

export default async function SessionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const view = await getSessionView(id);
  if (!view) notFound();

  // Extra context for the "Forged" receipt: round progress + what's next.
  const [state, counts, library, roundLeftovers] = await Promise.all([
    getRoundState(),
    getProgramDayCounts(view.session.programId),
    getExerciseLibrary(),
    view.session.isCatchUp ? getRoundLeftovers() : Promise.resolve([]),
  ]);

  // Progress and next day as they will read once THIS session completes —
  // both ways, since sets are logged after this render: the receipt picks by
  // the set count it finishes with (a session with no sets counts nothing).
  // Only shown while the round has no catch-up; otherwise the receipt waits
  // for the server's answer (catch-up's place depends on what was logged).
  const after = (setCount: number) => {
    const { doneCount, next } = progressAfterSession({
      days: state.days,
      round: state.round,
      doneDayIds: state.doneDayIds,
      storedRound: state.storedRound,
      session: { ...view.session, setCount },
    });
    const nextDay = next ? state.days.find((d) => d.id === next.id) : null;
    return { done: doneCount, nextDay: nextDay ? { name: nextDay.name } : null };
  };

  // Leftovers the catch-up picker can still offer. Work logged in a catch-up
  // session never pays a leftover, so the round still lists the session's own
  // exercises: leave out its entries and anything logged in it. An exercise
  // listed on two skipped days appears once, with its first listing — the one
  // the server copies when it is added.
  const inSession = new Set(view.exercises.map((e) => e.exerciseId));
  const leftovers: {
    exerciseId: string;
    targetSets: number;
    repMin: number;
    repMax: number;
    isExtra: boolean;
  }[] = [];
  for (const l of roundLeftovers) {
    if (inSession.has(l.exerciseId)) continue;
    inSession.add(l.exerciseId);
    leftovers.push({
      exerciseId: l.exerciseId,
      targetSets: l.targetSets,
      repMin: l.repMin,
      repMax: l.repMax,
      isExtra: l.isExtra,
    });
  }

  return (
    <SessionView
      view={view}
      roundTotal={state.days.length}
      roundAfter={{ withSets: after(1), withoutSets: after(0) }}
      catchUpStatus={state.catchUp.status}
      exerciseCount={counts.get(view.session.dayId) ?? view.exercises.length}
      library={library}
      leftovers={leftovers}
    />
  );
}
