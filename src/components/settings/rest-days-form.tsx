"use client";

import { useState, useTransition } from "react";
import { setRestWeekdaysAction } from "@/app/actions";
import { useT } from "@/components/i18n/i18n-provider";

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7];

// Rest weekdays as seven toggle chips (ISO 1 = Monday … 7 = Sunday). Each tap
// saves the whole selection; the chips update right away.
export function RestDaysForm({ selected }: { selected: number[] }) {
  const t = useT();
  const [rest, setRest] = useState(() => new Set(selected));
  const [, startTransition] = useTransition();

  function toggle(weekday: number) {
    const next = new Set(rest);
    if (next.has(weekday)) next.delete(weekday);
    else next.add(weekday);
    setRest(next);
    startTransition(async () => {
      await setRestWeekdaysAction({ weekdays: [...next] });
    });
  }

  return (
    <div>
      <p className="mb-2.5 text-xs text-muted-foreground">
        {t.settings.restDaysHint}
      </p>
      <div className="grid grid-cols-7 gap-1.5">
        {WEEKDAYS.map((weekday) => {
          const isRest = rest.has(weekday);
          return (
            <button
              key={weekday}
              type="button"
              onClick={() => toggle(weekday)}
              aria-pressed={isRest}
              className={`flex h-11 items-center justify-center rounded-[11px] font-display text-[13px] font-semibold tracking-[0.08em] uppercase transition-colors ${
                isRest
                  ? "bg-primary text-primary-foreground"
                  : "border border-input text-muted-foreground"
              }`}
            >
              {t.weekdaysShort[weekday]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
