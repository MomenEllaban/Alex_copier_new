import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * استبدال الماكينة بيعرض العقود اللي هتتحول والماكينة اللي هترجع قبل الحفظ.
 *
 * A replacement is not one record: it takes a machine off a customer, re-points
 * his contracts, creates the returned machine as stock and moves that stock. The
 * dialog only said "replace". The window now runs the same swap inside a
 * transaction it throws away and names the contracts, the two machines and the
 * value the returned one comes back at.
 */
const service = readFileSync("src/lib/machine-replacement.ts", "utf8");
const preview = readFileSync("src/lib/preview-machine-replacement.ts", "utf8");
const route = readFileSync("src/app/api/machines/[id]/replace/route.ts", "utf8");
const modal = readFileSync("src/components/ReplaceMachineModal.tsx", "utf8");

describe("replacing a machine", () => {
  it("asks the server for the swap before it saves", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewReplaceMachine(draft)");
    expect(modal).toContain('action: "preview"');
    expect(modal).toContain("setPreview(previewJson)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("replaceMachine({ ...input, client: tx as never })");
    // A preview must not open a second transaction: that one would commit.
    expect(service).toContain("if (input.client) return runOn(input.client as unknown as AuditTx);");
    expect(service).toContain("return auditTransaction(runOn,");
  });

  it("names the contracts that move and both machines", () => {
    expect(preview).toContain("migratedContractIds.length");
    expect(preview).toContain("الماكينة الخارجة من عند العميل");
    expect(preview).toContain("الماكينة الجديدة");
    expect(preview).toContain("مفيش بديل — العقد هيفضل بدون ماكينة");
  });

  it("shows the value the returned machine comes back at", () => {
    expect(preview).toContain("قيمة الاستبدال");
    expect(preview).toContain("warehouseName");
    expect(preview).toContain("stockQuantity");
  });
});
