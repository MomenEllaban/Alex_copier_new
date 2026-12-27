import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * عدد مش فلوس.
 *
 * The impact window prints every figure through the currency formatter, so a
 * line that counts things came out as «0.00 ← 28.00». A count says so with
 * `format: "count"` and prints as a plain number, and the window has to honour
 * that on both sides of the arrow — the before side is the one that was wrong.
 */
const dialog = readFileSync("src/components/ImpactPreviewDialog.tsx", "utf8");

describe("a count is printed as a count", () => {
  it("carries a count format on a line, separate from money", () => {
    expect(dialog).toContain('format?: "money" | "count"');
  });

  it("prints both sides of a count line without the currency formatter", () => {
    expect(dialog).toContain('line.format === "count" ? count(line.before) : figure(line.before)');
    expect(dialog).toContain('line.format === "count" ? count(line.after) : figure(line.after)');
  });

  it("formats a count with no decimals", () => {
    const start = dialog.indexOf("function count(");
    expect(start).toBeGreaterThan(-1);
    const body = dialog.slice(start, dialog.indexOf("function figure("));
    expect(body).toContain("formatNumberAr(value)");
    expect(body).not.toContain("minimumFractionDigits");
  });

  it("marks the payroll sheet's line count as a count, not money", () => {
    const preview = readFileSync("src/lib/payroll/preview-calculate.ts", "utf8");
    const line = preview.slice(preview.indexOf('label: "بنود الكشف"'), preview.indexOf('label: "بنود الكشف"') + 200);
    expect(line).toContain('format: "count"');
  });
});
