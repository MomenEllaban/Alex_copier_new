/**
 * Walking every page of a list, for an export.
 *
 * Every export in the app used to page through with a hand-written ceiling — 40
 * pages here, 100 there, 200 in three screens — and `break` when it got there.
 * The file then stopped at 8,000 or 40,000 rows without a word, which is the one
 * thing a spreadsheet must never do: a short file that looks complete.
 *
 * The walk now runs until the set is exhausted. A ceiling still exists, because a
 * broken endpoint that keeps answering the same page must not loop forever, but it
 * is far above any real list and it is reported: the caller gets `complete: false`
 * and the reason, writes it into the file and shows it on screen.
 */

export type ExportPage<T> = {
  items: T[];
  /** How many rows match in total, when the endpoint says. */
  total?: number;
};

export type CollectedPages<T> = {
  rows: T[];
  /** False when the walk stopped before the set was exhausted. */
  complete: boolean;
  stoppedBecause?: "exhausted" | "ceiling" | "failed";
  /** What went wrong, when it did. */
  failure?: string;
  /** How many pages were fetched, for the note in the file. */
  pages: number;
};

export const EXPORT_PAGE_SIZE = 200;

/**
 * Far above any list this app produces, and low enough that a broken endpoint
 * cannot spin: 5,000 pages at 200 rows is a million rows.
 */
export const EXPORT_PAGE_CEILING = 5_000;

export async function collectAllPages<T>(
  fetchPage: (page: number, pageSize: number) => Promise<ExportPage<T> | null>,
  options: { pageSize?: number; ceilingPages?: number } = {},
): Promise<CollectedPages<T>> {
  const pageSize = options.pageSize ?? EXPORT_PAGE_SIZE;
  const ceilingPages = options.ceilingPages ?? EXPORT_PAGE_CEILING;
  const rows: T[] = [];
  let pages = 0;

  for (let page = 1; page <= ceilingPages; page += 1) {
    let body: ExportPage<T> | null;
    try {
      body = await fetchPage(page, pageSize);
    } catch (error) {
      return {
        rows,
        complete: false,
        stoppedBecause: "failed",
        failure: error instanceof Error ? error.message : String(error),
        pages,
      };
    }
    pages = page;
    const batch = Array.isArray(body?.items) ? body.items : [];
    // A page that is not an array at all is a broken answer, not the end of the
    // list: say so instead of returning what happens to be in hand.
    if (!body || !Array.isArray(body.items)) {
      return { rows, complete: false, stoppedBecause: "failed", failure: "the endpoint did not answer with a list", pages };
    }
    rows.push(...batch);
    if (batch.length === 0) return { rows, complete: true, stoppedBecause: "exhausted", pages };
    if (typeof body.total === "number" && rows.length >= body.total) {
      return { rows, complete: true, stoppedBecause: "exhausted", pages };
    }
    // No total and a short page: that is the last page.
    if (typeof body.total !== "number" && batch.length < pageSize) {
      return { rows, complete: true, stoppedBecause: "exhausted", pages };
    }
  }

  return {
    rows,
    complete: false,
    stoppedBecause: "ceiling",
    failure: `the list did not finish after ${ceilingPages} pages`,
    pages: ceilingPages,
  };
}

/**
 * The line a short export writes under its rows. It names the count, so the
 * person reading the file sees how much is missing without the screen.
 */
export function shortExportNote(t: (key: string, values?: Record<string, string | number>) => string, rows: number): string {
  return t("common.thisExportStoppedEarly", { p1: rows });
}
