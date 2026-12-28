import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الخزينة الجديدة بتوري السند والقيد قبل ما تتفتح.
 *
 * The box opens empty and the opening balance arrives as a receipt with its own
 * entry. That is cash moving, and the screen used to open the box with the figure
 * typed onto the card and nothing in front of the accountant.
 */
const route = readFileSync("src/app/api/treasury/route.ts", "utf8");
const service = readFileSync("src/lib/create-treasury.ts", "utf8");
const preview = readFileSync("src/lib/preview-create-treasury.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/treasury/page.tsx", "utf8");

describe("a new treasury", () => {
  it("asks the server before the box exists", () => {
    expect(route).toContain("if (body.preview === true)");
    expect(route).toContain("previewCreateTreasury({");
    expect(page).toContain("preview: true");
    expect(page).toContain("setTreasuryCreatePreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createTreasury({ ...input, client: tx as never })");
    expect(route).toContain("createTreasury({");
    expect(service).toContain('voucherType: "RECEIPT"');
  });

  it("names the receipt, the two accounts and the balance", () => {
    expect(preview).toContain("سند قبض رصيد افتتاحي");
    expect(preview).toContain("1002 الخزينة / البنك");
    expect(preview).toContain("3900 أرصدة افتتاحية");
    expect(preview).toContain("رصيد الخزينة بعد الحفظ");
  });
});
