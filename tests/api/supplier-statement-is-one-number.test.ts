import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * رقم واحد للمورد في كل شاشة.
 *
 * The tester's supplier «أسعد» showed 342,000 in his statement and 0 in the
 * suppliers list with «عدد الفواتير 0». He is a شركة جملة آلات supplier carried
 * in the imported jumla ledger: the statement reads that ledger by name and the
 * list adds up the live books. Which of the two wins is a business decision that
 * is not mine, so the list keeps the live books — but the arithmetic underneath
 * it is the statement's own, and the detail route adds the opening balance the
 * list adds.
 */
const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("one payable per supplier, one definition", () => {
  it("the list uses the statement's arithmetic and keeps the live books", () => {
    const route = read("src/app/api/suppliers/route.ts");
    expect(route).toContain("buildSupplierStatement(");
    expect(route).toContain("const balance = statement.balance;");
    expect(route).toContain("const ordersCount = statement.ordersCount;");
    // No name is passed, so the imported جملة آلات ledger does not override a
    // live supplier here while that is still a decision.
    expect(route).toContain("// No name: the statement's arithmetic, but not its imported");
    // The hand-rolled payable is gone: it was the second definition.
    expect(route).not.toContain("const balance = totalPurchases - totalPayments + openingBalance;");
  });

  it("the supplier detail adds the opening balance the list adds", () => {
    const route = read("src/app/api/suppliers/[id]/route.ts");
    expect(route).toContain("ledgers: { select: { balance: true, companyId: true } }");
    expect(route).toContain("const openingBalance = -Number((supplier.ledgers ?? [])");
    expect(route).toContain("const balance = totalPurchases - totalPayments + openingBalance;");
    // The figure travels with the record, so a screen or export can show it.
    expect(route).toContain("openingBalance,");
  });

  it("a supplier statement has an address of its own", () => {
    const route = read("src/app/print/statement/supplier/[id]/route.ts");
    expect(route).toContain("loadSupplierStatement(");
    expect(route).toContain("buildSupplierStatementPrintHtml(");
    // Both print controls open that page instead of printing a hidden frame:
    // one is an anchor of its own, the other goes through openPrintUrl, and
    // neither may keep the browser-built sheet behind it.
    for (const file of ["src/components/SupplierStatementModal.tsx", "src/app/(dashboard)/suppliers/page.tsx"]) {
      const src = read(file);
      expect(src, file).toContain("/print/statement/supplier/");
      expect(src, file).not.toContain("buildSupplierStatementPrintHtml(");
      expect(src, file).not.toContain("printHtmlPage(");
    }
  });

  it("the statement is assembled in one place, for every screen", () => {
    const loader = read("src/lib/supplier-statement-server.ts");
    expect(loader).toContain("export async function loadSupplierStatement(");
    expect(loader).toContain("buildSupplierStatement(");
    // The voucher suggestion reads the same loader, so it cannot drift.
    const partyBalance = read("src/lib/treasury-party-balance.ts");
    expect(partyBalance).toContain("loadSupplierStatement(partyId");
    expect(partyBalance).not.toContain("buildSupplierStatement(");
  });
});
