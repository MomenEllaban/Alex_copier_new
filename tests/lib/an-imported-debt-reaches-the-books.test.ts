import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الرصيد اللي بييجي في ملف العملاء بيتسجل في الدفاتر، مش على الكارت بس.
 *
 * The import wrote the customer card and the ledger row, so both readers agreed —
 * but no entry was posted, so 1100 never carried the imported debt and the balance
 * sheet was short by the file's total. The import now posts one opening entry per
 * company for the whole batch (a hundred customers are not a hundred entries), and
 * the confirmation says how much actually landed in the books.
 */
const route = readFileSync("src/app/api/customers/import/route.ts", "utf8");
const dialog = readFileSync("src/components/ImportDialog.tsx", "utf8");

describe("importing customers with balances", () => {
  it("posts one opening entry per company, inside the import's transaction", () => {
    expect(route).toContain("openingByCompany");
    expect(route).toContain("resolveCustomerOpeningAccounts(tx, companyId)");
    expect(route).toContain('referenceType: "CUSTOMER_IMPORT_OPENING"');
    expect(route).toContain("postJournalEntry(tx, {");
  });

  it("counts only the money that actually reached a ledger", () => {
    expect(route).toContain("openingByCompany.set(bookedTo");
    expect(route).toContain("openingPostedTotal += rounded");
  });

  it("shows the posted total in the confirmation", () => {
    expect(dialog).toContain("openingPostedTotal");
    expect(dialog).toContain("اتسجل عليهم قيد افتتاحي");
    expect(dialog).toContain("1100");
  });

  it("still refuses a balance with no company, because it can reach no books", () => {
    expect(route).toContain("مفيش شركة — الرصيد مش هيوصل لدفتر أي شركة");
  });
});

describe("the preview card", () => {
  it("does not claim an entry was posted before the import runs", () => {
    // The preview returns openingPostedTotal as 0; rendering it printed
    // «0 ج.م. اتسجل عليهم قيد افتتاحي» directly under «إجمالي 1,500 ج.م.».
    const dialog = readFileSync("src/components/ImportDialog.tsx", "utf8");
    expect(dialog).toContain('typeof result.openingPostedTotal === "number" && result.openingPostedTotal > 0');
  });
});
