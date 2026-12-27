import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الخزينة بتقبل الرصيد السالب كحالة طبيعية.
 *
 * Momen, 27/12: a payment voucher may take a treasury below zero, and the system
 * shows the numbers and asks for a reason instead of refusing. The old
 * per-treasury «allowNegative» switch no longer decides anything: spending more
 * than the balance is the accountant's business decision, so it warns; only a
 * rule that protects the numbers themselves (an unbalanced entry, a missing
 * account, a negative amount) refuses.
 */
describe("a negative treasury is a warning, not a refusal", () => {
  it("no posting path refuses on the treasury's allowNegative switch", () => {
    for (const file of ["src/lib/treasury.ts", "src/app/api/expenses/preview/route.ts"]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} still refuses a payment because allowNegative is off`).not.toMatch(
        /!(\w+\.)?allowNegative\b/,
      );
    }
  });

  it("no screen blocks the save before the server can warn", () => {
    for (const file of [
      "src/components/treasury/TreasuryVoucherWorkspace.tsx",
      "src/app/(dashboard)/treasury/page.tsx",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} still stops a payment above the balance on the client`).not.toMatch(
        /!\w+(\.\w+)?\.allowNegative/,
      );
    }
  });

  it("the warning still carries the numbers and needs a written reason", () => {
    const source = readFileSync("src/lib/treasury.ts", "utf8");
    // The numbers are the message, and the confirmation code is the warning.
    expect(source).toContain("insufficientFundsMessage(");
    expect(source).toContain("INSUFFICIENT_FUNDS_CONFIRM_CODE");
    expect(source).toContain("TREASURY_PAYMENT_OVERDRAFT");
  });

  it("the preview shows the balance the box will land on instead of refusing", () => {
    const source = readFileSync("src/app/api/expenses/preview/route.ts", "utf8");
    expect(source).toContain("overdraftWarning");
    expect(source).not.toContain("TREASURY_OVERDRAFT_NOT_ALLOWED");
  });
});
