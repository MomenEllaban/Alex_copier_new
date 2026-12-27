import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * إذن صرف النقدية بيسمّي الجهة اللي اتدفع لها.
 *
 * Momen, 27/12: «فى اذن صرف النقديه عايزين نشيل الاخرى». Every payment out of the
 * box now names a supplier, a customer, an employee, an investor or a recorded
 * expense — the general «أخرى» card is gone from that screen. The receipt
 * voucher keeps its own card: he named the payment voucher and nothing else.
 *
 * The OTHER value itself is still part of the system: a treasury transfer posts
 * both of its legs as OTHER, the print sheet labels it, and the impact preview
 * names it. Removing the card must not remove the value.
 */
describe("the payment voucher names its party", () => {
  const workspace = readFileSync("src/components/treasury/TreasuryVoucherWorkspace.tsx", "utf8");

  it("offers no «أخرى» card on the payment voucher", () => {
    const paymentBlock = workspace.slice(workspace.indexOf(": [\n        { value: \"SUPPLIER\""));
    const end = paymentBlock.indexOf("];");
    const cards = paymentBlock.slice(0, end);
    expect(cards).toContain('value: "EXPENSE"');
    expect(cards, "the payment voucher still offers «أخرى»").not.toContain('value: "OTHER"');
  });

  it("keeps the receipt voucher's card", () => {
    const receiptBlock = workspace.slice(workspace.indexOf("const partyCards = isReceipt"));
    const cards = receiptBlock.slice(0, receiptBlock.indexOf(": ["));
    expect(cards).toContain('value: "OTHER"');
  });

  it("keeps the OTHER value for the system's own vouchers", () => {
    // A transfer posts both legs as OTHER; dropping the value would leave those
    // vouchers unlabelled on the sheet and in the log.
    expect(readFileSync("src/lib/treasury.ts", "utf8")).toContain('partyType: "OTHER"');
    expect(readFileSync("src/app/api/treasury/vouchers/[id]/print/route.ts", "utf8")).toContain('OTHER: "أخرى"');
    expect(readFileSync("src/app/api/treasury/transactions/preview/route.ts", "utf8")).toContain('OTHER: "الجهة"');
  });
});
