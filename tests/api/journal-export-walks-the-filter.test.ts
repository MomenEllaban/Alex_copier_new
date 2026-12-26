import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * التصدير بيطلّع الفلتر كله، مش الصفحة.
 *
 * The tester filtered 682 journal entries and the workbook came out with 25:
 * the export wrote `entries`, the rows the screen had loaded, and nothing on the
 * sheet said the other 657 were missing. The API pages, so the export walks the
 * pages with the screen's own filters — exactly as the printed journal does.
 */
const page = () =>
  fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/accounting/journal/page.tsx"), "utf8");

describe("the journal export carries every filtered row", () => {
  it("walks the pages instead of writing the rows on screen", () => {
    const source = page();
    expect(source).toContain("const loadAllJournalEntries = async ()");
    expect(source).toContain("pageSize=200");
    expect(source).toContain("while (pageNumber <= pages)");
    // The workbook is built from the walked rows, not from the page state.
    expect(source).toContain("for (const entry of allEntries)");
    expect(source).not.toContain("for (const entry of entries) {");
  });

  it("says so when the rows cannot be loaded, instead of writing a short file", () => {
    const source = page();
    expect(source).toContain("allEntries = await loadAllJournalEntries();");
    expect(source).toContain('toastError(t("ui.couldNotLoadTheEntries"));');
  });
});
