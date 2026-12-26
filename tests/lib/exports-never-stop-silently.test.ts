import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * An export that stops early has to say so.
 *
 * Every list export used to page through with a hand-written ceiling — 40 pages
 * on the shelf, 100 on three screens, 200 on three more — and `break` when it got
 * there. At 200 rows a page, three of those files ended at 40,000 rows with
 * nothing in the file or on screen to say the set was larger.
 *
 * The rule now: an export walks through `collectAllPages`, which runs until the
 * set is exhausted and reports when it could not, and the report goes into the
 * file and on screen. A hand-written page loop in an export is the defect coming
 * back, so this test reads the pages off disk and refuses one.
 */
const PAGES = path.join(process.cwd(), "src", "app", "(dashboard)");

const EXPORTING_PAGES = [
  "expenses",
  "products",
  "returns",
  "inventory",
  "customers",
  "contracts",
  "machines",
];

const read = (page: string) => fs.readFileSync(path.join(PAGES, page, "page.tsx"), "utf8");

describe("no export stops at a hand-written page ceiling", () => {
  it("has no counted page loop left in any exporting page", () => {
    const offenders = EXPORTING_PAGES.filter((page) => /for \(let index = 0; index < \d+; index \+= 1\)/.test(read(page)));
    expect(offenders).toEqual([]);
  });

  it("walks the shared helper instead", () => {
    const missing = EXPORTING_PAGES.filter((page) => !read(page).includes("collectAllPages"));
    expect(missing).toEqual([]);
  });

  it("says the file is short when the walk could not finish", () => {
    const missing = EXPORTING_PAGES.filter((page) => !read(page).includes("shortExportNote"));
    expect(missing).toEqual([]);
  });
});
