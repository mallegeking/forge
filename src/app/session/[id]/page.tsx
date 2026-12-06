import { notFound } from "next/navigation";
import {
  getSessionView,
  getProgramDayCounts,
  getExerciseLibrary,
} from "@/lib/queries";
import { getRoundState, parseIntSetting, ROUND_KEYS } from "@/lib/round";
import { getSetting } from "@/lib/settings-store";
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
  const [state, storedRaw, counts, library] = await Promise.all([
    getRoundState(),
    getSetting(ROUND_KEYS.current),
    getProgramDayCounts(view.session.programId),
    getExerciseLibrary(),
  ]);

  // Progress and next day as they will read once THIS session completes.
  const { doneCount, next } = progressAfterSession({
    days: state.days,
    round: state.round,
    doneDayIds: state.doneDayIds,
    storedRound: parseIntSetting(storedRaw, 1),
    session: view.session,
  });
  const nextDay = next ? state.days.find((d) => d.id === next.id) : null;

  return (
    <SessionView
      view={view}
      roundTotal={state.days.length}
      roundDoneAfter={doneCount}
      exerciseCount={counts.get(view.session.dayId) ?? view.exercises.length}
      nextDay={nextDay ? { name: nextDay.name } : null}
      library={library}
    />
  );
}
