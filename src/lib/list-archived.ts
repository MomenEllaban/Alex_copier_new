/**
 * The archived switch every list shares.
 *
 * A list asks for `archived=0` (the living rows, the screen's default), `1`
 * (the archived ones) or `all` (both). Each route wrote that three-way choice
 * out by hand, and a route that mistyped it silently answered the same rows for
 * every value — the reader picks «المؤرشفة فقط» and gets the living list back,
 * with no error to tell him the filter never applied.
 *
 * One function, so the three values mean one thing everywhere. Anything else —
 * absent, `all`, an unknown value — adds no clause and leaves the caller's own
 * default alone.
 */
export type ArchivedClause = { isActive: boolean } | null;

export function archivedWhere(value: string | null | undefined): ArchivedClause {
  const param = (value ?? "").trim().toLowerCase();
  // The three spellings callers actually send, plus the older `true`/`false`
  // pair the warehouse route used before the lists standardised on 0/1/all.
  if (param === "1" || param === "only" || param === "archived" || param === "true") return { isActive: false };
  if (param === "0" || param === "active" || param === "false") return { isActive: true };
  return null;
}
