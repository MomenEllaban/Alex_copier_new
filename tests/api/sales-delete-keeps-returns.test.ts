import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * حذف فاتورة ما بيمسحش المرتجع اللي عليها.
 *
 * Deleting SO-2026-000122 took the reversed return RET-2026-000059 with it, and a
 * document that was issued and then reversed disappeared from the returns screen.
 * A return is a document in its own right: it stays visible as reversed, detached
 * from an invoice that no longer exists.
 */
const route = fs.readFileSync(path.join(process.cwd(), "src/app/api/sales/[id]/route.ts"), "utf8");

describe("deleting an invoice", () => {
  it("never deletes its returns", () => {
    expect(route).not.toContain("returnTransaction.deleteMany");
  });

  it("keeps a reversed return visible as reversed, detached from the invoice", () => {
    expect(route).toContain("returnTransaction.updateMany");
    expect(route).toMatch(/status: "REVERSED"/);
    expect(route).toMatch(/data: \{ salesOrderId: null, status: "REVERSED" \}/);
  });

  it("detaches every remaining return before the invoice row goes", () => {
    expect(route).toMatch(/where: \{ salesOrderId: id \},\s*data: \{ salesOrderId: null \}/);
  });
});
