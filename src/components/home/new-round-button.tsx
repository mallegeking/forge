"use client";

import { useTransition } from "react";
import { startNewRoundAction } from "@/app/actions";
import { useT } from "@/components/i18n/i18n-provider";

// Close the current round early. Days not done in it are dropped, hence the
// confirm.
export function NewRoundButton() {
  const t = useT();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(t.home.newRoundConfirm)) return;
        startTransition(async () => {
          await startNewRoundAction();
        });
      }}
      className="inline-block font-semibold text-[11px] tracking-[0.12em] text-muted-foreground uppercase disabled:opacity-60"
    >
      {t.home.newRound}
    </button>
  );
}
