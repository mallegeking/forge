import { notFound } from "next/navigation";
import {
  getSessionView,
  getProgramDayCounts,
  getExerciseLibrary,
} from "@/lib/queries";
import { getRoundState } from "@/lib/round";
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
  const [state, counts, library] = await Promise.all([
    getRoundState(),
    getProgramDayCounts(view.session.programId),
    getExerciseLibrary(),
  ]);

  // Progress and next day as they will read once THIS session completes —
  // both ways, since sets are logged after this render: the receipt picks by
  // the set count it finishes with (a session with no sets counts nothing).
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

  return (
    <SessionView
      view={view}
      roundTotal={state.days.length}
      roundAfter={{ withSets: after(1), withoutSets: after(0) }}
      exerciseCount={counts.get(view.session.dayId) ?? view.exercises.length}
      library={library}
    />
  );
}
