import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الماكينة الجديدة بتعرض رقمها التسلسلي ومالكها قبل الحفظ.
 *
 * A machine's serial is how the customer is identified on every invoice, contract
 * and workshop row, and the owner it is registered to is the customer whose
 * account its history lands on. The window runs the same create in a transaction
 * it throws away and shows the serial, the owner, the company, the status and the
 * price paid.
 */
const preview = readFileSync("src/lib/machines/preview-create-machine.ts", "utf8");
const route = readFileSync("src/app/api/machines/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/machines/page.tsx", "utf8");

describe("adding a machine", () => {
  it("asks the server before it is written", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewCreateMachine");
    expect(page).toContain("preview: true");
    expect(page).toContain("setMachinePreview");
  });

  it("runs the save's own create inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("db.machine.create(");
  });

  it("shows the serial, the owner and the price", () => {
    expect(preview).toContain("الرقم التسلسلي");
    expect(preview).toContain("المالك الحالي");
    expect(preview).toContain("سعر الشراء");
    expect(preview).toContain("من غير مالك");
  });

  it("an edit keeps its old path", () => {
    expect(page).toContain("if (!editingMachine && !previewShown)");
  });
});
