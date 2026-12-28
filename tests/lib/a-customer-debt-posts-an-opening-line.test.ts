import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * رصيد العميل الافتتاحي بيتسجل بقيد، مش رقم على الكارت.
 *
 * The customer form sent totalDebt/remainingDebt and the route wrote them onto the
 * customer row only. Company-scoped screens read the balance from the ledger, so a
 * debt typed at create read as zero for the accountant and as the typed figure for
 * a group user: one record, two answers, and the accountant's copy lost the money.
 * The debt now posts through the same writer the opening-balances screen uses for a
 * customer line, in the create's own transaction, and the window shows the entry.
 */
const writer = readFileSync("src/lib/accounting/customer-opening-line.ts", "utf8");
const preview = readFileSync("src/lib/customers/preview-create-customer.ts", "utf8");
const route = readFileSync("src/app/api/customers/route.ts", "utf8");
const edit = readFileSync("src/app/api/customers/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/customers/page.tsx", "utf8");

describe("a customer's opening debt", () => {
  it("is never written onto the customer row alone", () => {
    expect(route).toContain("totalDebt: 0,");
    expect(route).toContain("remainingDebt: 0,");
    expect(route).toContain("postCustomerOpeningLine(tx,");
  });

  it("writes the card, the ledger and the entry together", () => {
    expect(writer).toContain("applyCustomerOpeningBalance");
    expect(writer).toContain("customerLedger.upsert");
    expect(writer).toContain("balance: { increment: input.amount }");
    expect(writer).toContain("postJournalEntry");
    expect(writer).toContain('CUSTOMER_RECEIVABLE');
  });

  it("refuses in plain Arabic when the chart cannot take the line", () => {
    expect(writer).toContain("CHART_OF_ACCOUNTS_INCOMPLETE");
    expect(writer).toContain("3900");
    expect(writer).toContain("مش هنقدر نسجل الرصيد");
  });

  it("shows the entry and the balance before it is saved", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewCreateCustomer");
    expect(page).toContain('action: "preview"');
    expect(preview).toContain("journal:");
    expect(preview).toContain("رصيد افتتاحي بيتسجل على حساب العميل");
  });

  it("will not let an edit type over the balance", () => {
    expect(edit).toContain("BALANCE_NEEDS_A_VOUCHER");
    expect(edit).toContain("ما بيتعدلش من كارت العميل");
  });
});
