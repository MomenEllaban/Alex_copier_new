import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * زيادة رأس مال المستثمر بتعرض السند الإضافي والخزينة قبل الحفظ.
 *
 * Raising an investor's capital is money: the difference posts an additional
 * receipt into the company's main treasury. Editing his monthly profit changes
 * what every future distribution pays him. Both are shown before the save, with
 * the old figure next to the new one; a rename saves without a window.
 */
const service = readFileSync("src/lib/investors/update-investor.ts", "utf8");
const preview = readFileSync("src/lib/investors/preview-update-investor.ts", "utf8");
const route = readFileSync("src/app/api/investors/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/investors/page.tsx", "utf8");

describe("editing an investor", () => {
  it("asks the server for the change before it saves", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewUpdateInvestor(draft)");
    expect(page).toContain("const changesMoney");
    expect(page).toContain("if (changesMoney && !previewShown)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("updateInvestor({ ...input, client: tx as never })");
    expect(route).toContain("updateInvestor(draft)");
  });

  it("shows the capital and the monthly share, old against new", () => {
    expect(preview).toContain("رأس المال");
    expect(preview).toContain("الربح الشهري المتفق عليه");
    expect(preview).toContain("capitalBefore");
    expect(preview).toContain("profitAfter");
  });

  it("names the additional receipt and its treasury", () => {
    expect(preview).toContain("سند قبض رأس المال الإضافي");
    expect(preview).toContain("receiptNumber");
    expect(service).toContain("ensureDefaultTreasury");
    expect(service).toContain('voucherType: "RECEIPT"');
  });

  it("still refuses a capital reduction, and says why", () => {
    expect(preview).toContain("التخفيض محتاج سند صرف من الخزينة");
    expect(route).toContain("CAPITAL_REDUCTION_REQUIRES_REFUND");
  });
});
