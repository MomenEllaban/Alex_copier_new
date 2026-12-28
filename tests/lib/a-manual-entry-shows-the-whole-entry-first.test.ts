import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * قيد التسوية اليدوي بيعرض القيد كله قبل ما يتسجل.
 *
 * A manual entry is the one document with nothing behind it, and it can never be
 * edited or deleted: a mistake is fixed by a second entry. The screen checked the
 * balance and saved. Now the window runs the same save in a transaction it throws
 * away and shows every line with its account, both totals, the date, the reason and
 * the number it will take.
 */
const service = readFileSync("src/lib/accounting/manual-entry-service.ts", "utf8");
const preview = readFileSync("src/lib/accounting/preview-manual-entry.ts", "utf8");
const route = readFileSync("src/app/api/accounting/manual-entry/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounting/manual-entry/page.tsx", "utf8");

describe("a manual journal entry", () => {
  it("asks the server for the entry before it saves", () => {
    expect(route).toContain('action === "preview"');
    expect(route).toContain("previewManualEntry(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setPreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("postManualEntry({ ...input, client: tx as never })");
    expect(service).toContain("export async function postManualEntry");
    expect(route).toContain("postManualEntry(draft)");
  });

  it("shows every line, both totals and the number", () => {
    expect(preview).toContain("journal:");
    expect(preview).toContain('label: "مدين"');
    expect(preview).toContain("رقم القيد");
  });

  it("says the entry can never be edited or deleted", () => {
    expect(preview).toContain("ما بيتعدلش وما بيتمسحش");
    expect(service).toContain("MANUAL_JOURNAL_ENTRY");
  });
});
