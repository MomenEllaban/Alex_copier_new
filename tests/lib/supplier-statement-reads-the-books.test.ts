import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildSupplierStatement } from "@/lib/supplier-statement";

/**
 * الكتب هي المصدر.
 *
 * The statement used to read the previous system's hard-coded جملة آلات ledger by
 * supplier NAME and build the whole sheet from it: أسعد printed 342,000 with no
 * order and no payment in the books, and الدولية printed 368,250 against a ledger
 * of 143,000. The books are the source now — SupplierLedger opening row, purchase
 * orders, supplier payments, receipt vouchers — and the file is history.
 */
describe("the supplier statement reads the books", () => {
  it("ignores the historical ledger even for a name it carries", () => {
    // «أسعد» is in the old file with a closing balance of 342,000.
    const empty = buildSupplierStatement("supplier-1", [], [], "أسعد", [], "ar", 0);
    expect(empty.balance).toBe(0);
    expect(empty.entries).toHaveLength(0);
    expect(empty.totalPurchases).toBe(0);
  });

  it("balances from the opening row and the documents, nothing else", () => {
    const opening = buildSupplierStatement("supplier-1", [], [], "أسعد", [], "ar", 143000);
    expect(opening.balance).toBe(143000);
    const withOrder = buildSupplierStatement(
      "supplier-1",
      [{ id: "po1", supplierId: "supplier-1", status: "RECEIVED", total: 1000, orderDate: "2026-12-01", createdAt: "2026-12-01T00:00:00.000Z" } as never],
      [],
      "أسعد",
      [],
      "ar",
      143000,
    );
    expect(withOrder.balance).toBe(144000);
    const withPayment = buildSupplierStatement(
      "supplier-1",
      [{ id: "po1", supplierId: "supplier-1", status: "RECEIVED", total: 1000, orderDate: "2026-12-01", createdAt: "2026-12-01T00:00:00.000Z" } as never],
      [],
      "أسعد",
      [{ id: "p1", supplierId: "supplier-1", amount: 400, paymentDate: "2026-12-02", createdAt: "2026-12-02T00:00:00.000Z" } as never],
      "ar",
      143000,
    );
    expect(withPayment.balance).toBe(143600);
  });

  it("nothing at runtime imports the historical file", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
      }
    };
    walk(path.join(process.cwd(), "src"));
    for (const file of files) {
      const source = fs.readFileSync(file, "utf8");
      if (!source.includes("jumla-suppliers-ledger")) continue;
      // Only the type may travel; the data itself must never be imported.
      expect(source, file).not.toMatch(/^import \{[^}]*\} from "@\/lib\/jumla-suppliers-ledger";/m);
      expect(source, file).toContain("import type");
    }
    // The file itself says what it is.
    const ledger = fs.readFileSync(path.join(process.cwd(), "src/lib/jumla-suppliers-ledger.ts"), "utf8");
    expect(ledger).toContain("HISTORICAL DATA — NOT A SOURCE");
    expect(ledger).toContain("31/8/2026");
  });
});
