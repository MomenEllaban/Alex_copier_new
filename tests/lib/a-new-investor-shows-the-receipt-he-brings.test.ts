import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * المستثمر الجديد بيعرض سند رأس المال والخزينة اللي الفلوس هتدخلها قبل الحفظ.
 *
 * Adding an investor with capital posts a receipt voucher into a chosen treasury:
 * that is money leaving nobody's hand and appearing in the company's cash. The
 * dialog only said "add". The window now runs the same save inside a transaction
 * it throws away and names the treasury, the voucher and the monthly share.
 */
const service = readFileSync("src/lib/investors/create-investor.ts", "utf8");
const preview = readFileSync("src/lib/investors/preview-create-investor.ts", "utf8");
const route = readFileSync("src/app/api/investors/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/investors/page.tsx", "utf8");

describe("a new investor", () => {
  it("asks the server for the receipt before it saves", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewCreateInvestor(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setInvestorPreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createInvestor({ ...input, client: tx as never })");
    expect(route).toContain("createInvestor(draft)");
  });

  it("names the treasury and the voucher the capital lands as", () => {
    expect(preview).toContain("سند قبض رأس المال");
    expect(preview).toContain("capitalReceiptNumber");
    expect(preview).toContain("خزينة");
    expect(service).toContain('voucherType: "RECEIPT"');
  });

  it("says when the capital is not going into a treasury at all", () => {
    expect(preview).toContain("المبلغ مش داخل الخزينة");
  });

  it("keeps the zero-monthly-profit warning in front of the reader", () => {
    expect(preview).toContain("مش هياخد أي حصة");
    expect(service).toContain("zeroMonthlyProfitWarning");
  });
});
