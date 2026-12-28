import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * استيراد المستثمرين بيقول فلوس الملف هتتسجل فين — وقبل الحفظ.
 *
 * The import creates investors with capital and a monthly share, and posts no
 * treasury receipt at all: the cash the sheet describes never enters a treasury.
 * The preview only counted rows. It now adds up the file's capital and monthly
 * profit from the rows that will actually be written, and says in words that the
 * import moves no cash.
 */
const route = readFileSync("src/app/api/investors/import/route.ts", "utf8");
const dialog = readFileSync("src/components/ImportDialog.tsx", "utf8");

describe("importing investors", () => {
  it("adds up the money in the rows that will be written", () => {
    expect(route).toContain("withCapital");
    expect(route).toContain("capitalTotal");
    expect(route).toContain("monthlyProfitTotal");
    // Counted from `valid`, the rows that pass validation, not from the raw file.
    expect(route).toContain("for (const row of valid) {");
  });

  it("shows the totals on the preview, before the commit", () => {
    expect(dialog).toContain("withCapital");
    expect(dialog).toContain("capitalTotal");
    expect(dialog).toContain("monthlyProfitTotal");
  });

  it("says the import posts no receipt and moves no cash", () => {
    expect(dialog).toContain("الاستيراد مش بيعمل سند قبض ومش بيدخل الخزينة");
    expect(dialog).toContain("سجّل السند من شاشة المستثمرين بعد الاستيراد");
  });

  it("says so when the file carries no capital at all", () => {
    expect(dialog).toContain("الملف مفيهوش رأس مال لأي مستثمر");
  });
});
