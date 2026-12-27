import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * A paged read needs a total order.
 *
 * Ordering by createdAt alone is not one: two rows written in the same
 * millisecond come back in whatever order the database likes, and that order can
 * differ between two requests. Page 1 and page 2 are two requests, so a row can
 * appear on both and another can appear on neither — in the table and in the
 * export, silently.
 *
 * The fix is the id as the tiebreaker, and the export has to walk the same order
 * as the screen or the file disagrees with what the person just looked at.
 */
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", "api", file), "utf8");

const PAGED = ["expenses/route.ts", "returns/route.ts", "service-requests/route.ts"];

describe("paged lists order by createdAt and id", () => {
  it.each(PAGED)("%s breaks the timestamp tie with the id", (file) => {
    const source = read(file);
    expect(source).toContain('orderBy: [{ createdAt: "desc" }, { id: "desc" }]');
  });

  it.each(["expenses/route.ts", "returns/route.ts"])("%s leaves nothing ordering by the timestamp alone", (file) => {
    // These two have no single-row lookup, so any bare createdAt order is a page.
    expect(read(file)).not.toMatch(/orderBy: \{ createdAt: "desc" \}/);
  });
});
