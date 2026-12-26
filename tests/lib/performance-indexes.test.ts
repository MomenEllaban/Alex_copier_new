import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * الفهارس اللي كل شاشة محتاجاها.
 *
 * Every account balance and the trial balance group by accountId on a table that
 * had no index at all, the invoice list filters company + a date range, and the
 * suppliers list filters by company on a table with no index. The migration that
 * adds them records the production sizes it was safe at and says they must be
 * re-checked before any future index batch.
 */
const schema = () => fs.readFileSync(path.join(process.cwd(), "prisma/schema.prisma"), "utf8");
const migration = () =>
  fs.readFileSync(path.join(process.cwd(), "prisma/migrations/20261226220000_performance_indexes/migration.sql"), "utf8");

describe("the indexes the screens read by", () => {
  it("the schema declares them", () => {
    const source = schema();
    expect(source).toContain("@@index([accountId])");
    expect(source).toContain("@@index([journalEntryId])");
    expect(source).toContain("@@index([companyId, orderDate])");
    // The supplier model carries exactly the company index the list filters on.
    const supplier = source.slice(source.indexOf("model Supplier {"), source.indexOf("model SupplierPayment {"));
    expect(supplier).toContain("@@index([companyId])");
  });

  it("the migration creates each of them and records the sizes it was safe at", () => {
    const sql = migration();
    for (const name of [
      "JournalEntryItem_accountId_idx",
      "JournalEntryItem_journalEntryId_idx",
      "SalesOrder_companyId_orderDate_idx",
      "Supplier_companyId_idx",
    ]) {
      expect(sql).toContain(`CREATE INDEX "${name}"`);
    }
    // The next batch has to know these numbers were tiny.
    expect(sql).toContain("3 rows");
    expect(sql).toContain("must be re-checked before any future index batch");
    expect(sql).toContain("CONCURRENTLY");
  });
});
