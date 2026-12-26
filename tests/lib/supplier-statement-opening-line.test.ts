import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildSupplierStatement } from "@/lib/supplier-statement";

/**
 * الرصيد الافتتاحي ظاهر ومكتوب.
 *
 * The statement window showed «إجمالي المستحق 0» and «إجمالي المسدد 0» above
 * «صافي الرصيد 314,250»: the opening balance is in the net and in neither total,
 * which reads as a contradiction. And the opening row printed «Invalid Date»
 * where the sheet prints «—», because it has no date of its own.
 */
const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

describe("the opening balance is on the statement and it is dated honestly", () => {
  it("the statement carries the opening figure it was built with", () => {
    const st = buildSupplierStatement("supplier-1", [], [], "مورد", [], "ar", 314250);
    expect(st.opening).toBe(314250);
    expect(st.totalPurchases).toBe(0);
    expect(st.totalPaid).toBe(0);
    expect(st.balance).toBe(314250);
  });

  it("both summary boxes say the net includes it", () => {
    for (const file of ["src/components/SupplierStatementModal.tsx", "src/app/(dashboard)/suppliers/page.tsx"]) {
      const source = read(file);
      expect(source, file).toContain('t("ui.openingBalanceIncluded"');
      expect(source, file).toMatch(/\(statement\.opening \?\? 0\)|Number\(st\.opening \?\? 0\)/);
    }
  });

  it("an opening row with no date reads «—», never Invalid Date", () => {
    for (const file of ["src/components/SupplierStatementModal.tsx", "src/app/(dashboard)/suppliers/page.tsx"]) {
      const source = read(file);
      const start = source.indexOf("const dateFmt = (v: string) => {");
      expect(start, file).toBeGreaterThan(-1);
      const body = source.slice(start, start + 700);
      // The empty date is answered before new Date touches it.
      expect(body, file).toContain('if (!v || !v.trim()) return "—";');
      expect(body, file).toContain("Number.isNaN(parsed.getTime())");
    }
  });
});
