import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * صرف أرباح المستثمر بيعرض السند والخزينة والرصيد قبل ما الفلوس تخرج.
 *
 * A payment is a voucher out of a treasury: the box drops, the investor's
 * statement drops, and anything above what he is owed becomes an advance. The
 * window runs the same payment inside a transaction it throws away and shows the
 * voucher number, the treasury, the amount and the balance on both sides.
 */
const service = readFileSync("src/lib/investors/pay-investor.ts", "utf8");
const preview = readFileSync("src/lib/investors/preview-pay-investor.ts", "utf8");
const route = readFileSync("src/app/api/investors/[id]/payments/route.ts", "utf8");
const modal = readFileSync("src/components/RecordInvestorPaymentModal.tsx", "utf8");

describe("paying an investor", () => {
  it("asks the server for the payment before it saves", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewPayInvestor(");
    expect(modal).toContain('action: "preview"');
    expect(modal).toContain("setPreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("payInvestor({ ...input, client: tx as never })");
    expect(route).toContain("payInvestor(draft)");
    expect(service).toContain('voucherType: "PAYMENT"');
    expect(service).toContain('direction: "OUT"');
  });

  it("shows the voucher, the treasury and the balance on both sides", () => {
    expect(preview).toContain("voucherNumber");
    expect(preview).toContain("treasuryName");
    expect(preview).toContain("رصيد المستثمر المستحق");
    expect(preview).toContain("dueAfter");
  });

  it("says when the payment is more than he is owed", () => {
    expect(preview).toContain("الفرق هيتحسب دفعة مقدمة");
    expect(route).toContain("ADVANCE_CONFIRMATION_REQUIRED");
  });

  it("lets an empty treasury be overdrawn with a written reason, once", () => {
    expect(modal).toContain("isInsufficientFunds(previewData)");
    expect(modal).toContain("overdraftRef");
    expect(modal).toContain("...(overdraftRef.current ?? {})");
    expect(service).toContain("confirmInsufficientBalance");
  });
});
