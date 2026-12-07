/** Format a weight without trailing zeros (e.g. 60, 57.5, 47.25) — keeps up to
    2 decimals so finer machine increments render exactly. */
export function formatWeight(kg: number): string {
  return Number.isInteger(kg) ? String(kg) : parseFloat(kg.toFixed(2)).toString();
}

/**
 * Compact day name for tight display-type layouts (home hero, week rail,
 * session/receipt titles): drops any parenthetical detail —
 * "Lower A (Quad Focus)" → "Lower A". The full name stays visible in the
 * program editor.
 */
export function shortDayName(name: string): string {
  const short = name.replace(/\s*\([^)]*\)/g, "").trim();
  return short.length > 0 ? short : name;
}

/** At most one decimal, without a trailing ".0" (2 → "2", 10.5 → "10.5"). */
export function formatOneDecimal(n: number): string {
  return parseFloat(n.toFixed(1)).toString();
}

/** "60 × 10" style set label. */
export function formatSet(weightKg: number, reps: number): string {
  return `${formatWeight(weightKg)} × ${reps}`;
}

/** Localized labels for {@link formatRelativeDay} (a subset of dict.common). */
export type RelDayLabels = {
  today: string;
  yesterday: string;
  daysAgoSuffix: string;
  weeksAgoSuffix: string;
};

/**
 * Short relative day: today / yesterday / "3d ago" / "2w ago" / a date.
 * Labels and the date locale are passed in so the output follows the active
 * UI language (the numeric prefixes stay locale-neutral).
 */
export function formatRelativeDay(
  date: Date,
  labels: RelDayLabels,
  locale: string = "en",
  now = new Date(),
): string {
  const a = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((b.getTime() - a.getTime()) / (24 * 60 * 60 * 1000));
  if (days <= 0) return labels.today;
  if (days === 1) return labels.yesterday;
  if (days < 7) return `${days}${labels.daysAgoSuffix}`;
  if (days < 28) return `${Math.floor(days / 7)}${labels.weeksAgoSuffix}`;
  return date.toLocaleDateString(locale, { day: "numeric", month: "short" });
}

/**
 * Join dictionary fragments and values with single spaces, dropping empty
 * parts — a language may leave a prefix or suffix empty ("" + "Pull" +
 * "jetzt starten?" → "Pull jetzt starten?").
 */
export function joinWords(...parts: (string | number)[]): string {
  return parts.filter((p) => p !== "").join(" ");
}
