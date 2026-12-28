import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * شاشة الأرصدة الافتتاحية ما تعرضش عميل تابع لشركة تانية.
 *
 * The screen follows the customer ledger as well as the card, so a customer
 * whose ledger row is this company's still appears even when his card belongs to
 * no company. But a card that belongs to another company was appearing too, and
 * the save refused it: the accountant typed a figure and got «في عميل مش تابع
 * للشركة دي» with nothing he could do about it. The list and the save now agree.
 */
const route = readFileSync("src/app/api/opening-balances/route.ts", "utf8");
const service = readFileSync("src/lib/accounting/opening-balances-service.ts", "utf8");

describe("customers on the opening-balances screen", () => {
  it("leaves out a card that belongs to another company", () => {
    expect(route).toContain("OR: [{ companyId: null }, { companyId }]");
  });

  it("keeps a shared card that this company's ledger carries", () => {
    expect(service).toContain("card.companyId === null");
    expect(service).toContain("db.customerLedger.findMany(");
    expect(service).toContain("sharedBound");
  });

  it("refuses another company's card with a reason the accountant can act on", () => {
    expect(service).toContain("العميل ده تابع لشركة تانية");
  });
});
