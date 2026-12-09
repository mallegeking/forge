"use client";

import { useTransition } from "react";
import { skipCatchUpAction } from "@/app/actions";
import { useT } from "@/components/i18n/i18n-provider";

// Skip this round's catch-up. The leftovers are dropped and the next round
// starts, hence the confirm. The server only acts while catch-up is next.
export function SkipCatchUpButton() {
  const t = useT();
  const [pending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => {
        if (!window.confirm(t.home.skipCatchUpConfirm)) return;
        startTransition(async () => {
          await skipCatchUpAction();
        });
      }}
      className="inline-block font-semibold text-[11px] tracking-[0.12em] text-muted-foreground uppercase disabled:opacity-60"
    >
      {t.home.skipCatchUp}
    </button>
  );
}
