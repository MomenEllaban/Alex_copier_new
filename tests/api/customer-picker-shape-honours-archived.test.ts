import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * ?fields=id,name لازم يحترم أرشيف العميل.
 *
 * The pickers' shape ignored archived, so a deleted customer stayed selectable on
 * a new contract or invoice while the customers screen hid it. Proven against the
 * test database: fields=id,name&archived=0 returned 8 rows (the same set the
 * screen shows) and the same request without the parameter returned 9, the
 * archived «تيست 2 عميل القطاعي 3» among them.
 */
const route = () => fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/route.ts"), "utf8");

describe("the customer picker shape answers the archive filter", () => {
  it("reads archived and isActive in the lightweight branch", () => {
    const source = route();
    const lightStart = source.indexOf('const wantsLightShape = params.get("fields") === "id,name";');
    expect(lightStart).toBeGreaterThan(-1);
    const light = source.slice(lightStart, source.indexOf("const includeParam"));
    expect(light).toContain('params.get("archived")');
    expect(light).toContain('params.get("isActive")');
    expect(light).toContain("{ isActive: true }");
    expect(light).toContain("{ isActive: false }");
    // The archive clause is ANDed with the rest, never spread over it.
    expect(light).toContain("{ AND: [where, archiveClause] }");
  });

  it("the pickers still ask for the living customers explicitly", () => {
    for (const file of [
      "src/app/(dashboard)/contracts/page.tsx",
      "src/app/(dashboard)/sales/page.tsx",
      "src/app/(dashboard)/settlements/page.tsx",
      "src/app/(dashboard)/machines/page.tsx",
      "src/app/(dashboard)/service-requests/page.tsx",
      "src/app/(dashboard)/treasury/page.tsx",
      "src/components/treasury/TreasuryVoucherWorkspace.tsx",
    ]) {
      expect(fs.readFileSync(path.join(process.cwd(), file), "utf8"), file).toMatch(/archived=0|archived: "0"/);
    }
  });
});
