import { db } from "@/db";
import { settings } from "@/db/schema";
import { eq } from "drizzle-orm";

// --- Settings (key/value app state) ---
//
// Kept apart from mutations.ts so read-side modules (queries.ts, round.ts) can
// use settings without importing the whole mutation layer.

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row?.value ?? null;
}

export async function setSetting(key: string, value: string) {
  const existing = await getSetting(key);
  if (existing === null) {
    await db.insert(settings).values({ key, value });
  } else {
    await db.update(settings).set({ value }).where(eq(settings.key, key));
  }
}
