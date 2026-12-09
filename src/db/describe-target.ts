/**
 * The database a script works on, without credentials: the path for a
 * `file:` URL, otherwise the URL without user, password or query (where an
 * auth token can sit). Same default as src/db/index.ts.
 */
export function describeTarget(): string {
  const raw = process.env.TURSO_DATABASE_URL ?? "file:local.db";
  if (raw.startsWith("file:")) return raw.slice("file:".length);
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    url.search = "";
    return url.toString();
  } catch {
    return "(unparseable TURSO_DATABASE_URL)";
  }
}
