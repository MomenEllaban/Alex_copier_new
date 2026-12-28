import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الخزينة بتفتح بسند قبض وقيد، مش برقم مكتوب على الكارت.
 *
 * A new treasury used to take its opening balance straight into currentBalance:
 * money in a box with no voucher and no entry behind it, which the dashboard's own
 * drift check then flagged as a book needing correction from day one. The box now
 * opens empty, a receipt voucher puts the money in, and the entry is cash against
 * «أرصدة افتتاحية».
 */
const line = readFileSync("src/lib/accounting/opening-cash-line.ts", "utf8");
// The write moved into its own module so the window can run it inside a
// transaction it throws away; the assertions follow it there.
const route = readFileSync("src/lib/create-treasury.ts", "utf8");

describe("a treasury opening balance", () => {
  it("is never typed onto the card", () => {
    expect(route).toContain("openingBalance: 0,");
    expect(route).toContain("currentBalance: 0,");
  });

  it("arrives as a receipt voucher", () => {
    expect(route).toContain('voucherType: "RECEIPT"');
    expect(route).toContain("رصيد افتتاحي للخزينة");
    expect(route).toContain('accounting: "skip"');
  });

  it("posts its own entry: cash against opening equity", () => {
    expect(line).toContain("TREASURY_OPENING_REF");
    expect(line).toContain("postJournalEntry");
    expect(line).toContain("3900");
    expect(line).toContain("1001");
  });

  it("refuses in plain Arabic when the chart cannot take it", () => {
    expect(line).toContain("TREASURY_ACCOUNT_MISSING");
    expect(line).toContain("CHART_OF_ACCOUNTS_INCOMPLETE");
    expect(line).toContain("مش هنقدر نسجل الرصيد الافتتاحي");
  });
});
