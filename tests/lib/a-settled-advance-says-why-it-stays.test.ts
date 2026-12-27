import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * السلفة المسددة مش بتتمسح، وبتقول ليه.
 *
 * A settled advance is history: the money moved and the receipt is in the
 * treasury, so the row keeps no delete button. The decision is that it explains
 * itself in the row instead of looking like a dead button, so the accountant
 * reads a reason and not a gap.
 */
const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");
const strings = (JSON.parse(readFileSync("src/i18n/ar.json", "utf8")) as { ui: Record<string, string> }).ui;

describe("a settled advance", () => {
  it("is not deletable", () => {
    expect(page).toContain('const canDeleteAdv =\n                          adv.status !== "COMPLETED" && !adv.payrollItemId;');
  });

  it("says in the row why it stays, in plain Arabic", () => {
    expect(page).toContain('t("ui.settledCannotBeDeleted")');
    const text = strings["settledCannotBeDeleted"];
    expect(text).toBeTruthy();
    expect(text).toContain("مش بتتمسح");
    expect(text).toContain("الخزينة");
    // No English and no field names in a sentence the accountant reads.
    expect(/[A-Za-z]/.test(text)).toBe(false);
  });
});
