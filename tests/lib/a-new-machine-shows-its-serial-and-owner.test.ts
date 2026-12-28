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
    expect(route).toContain("if (preview === true) {");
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

  it("an edit gets the same window, because it can move the owner", () => {
    // The edit now shows its own window: a change of owner writes an ownership
    // row, and the reader should see the owner it moves to.
    expect(page).toContain("if (!previewShown)");
    expect(page).toContain('editingMachine ? "احفظ التعديل" : "احفظ الماكينة"');
  });

  it("does not hand the window's own flag to the column guard", () => {
    // The guard refuses anything that is not a machine column, and it ran before
    // the preview branch: every preview came back «الحقل «preview» غير معروف»,
    // and since the screen posts the preview first, no machine could be added.
    const route = readFileSync("src/app/api/machines/route.ts", "utf8");
    expect(route).toContain("const { currentOwnerId, companyId, preview, ...data } = body;");
    expect(route).toContain("if (preview === true) {");
    expect(route).not.toContain("if (body.preview === true) {");
  });
});

describe("deleting a mistyped machine", () => {
  it("does not keep a machine alive on its ownership rows alone", () => {
    // A machine typed by mistake — serial, an owner, nothing else — was refused
    // with «لها 1 سجل ملكية», so a test row stayed on a real customer's record
    // with no way to remove it. History that would leave a hole still refuses.
    const lib = readFileSync("src/lib/machine-replacement.ts", "utf8");
    const guard = lib.slice(lib.indexOf("export function isMachineDeletable"));
    const body = guard.slice(0, guard.indexOf("export function describeMachineBlockers"));
    expect(body).not.toContain("blockers.ownerHistory === 0");
    expect(body).toContain("blockers.contracts.length === 0");
    expect(body).toContain("blockers.serviceRequests === 0");
    expect(body).toContain("blockers.copierTests === 0");
    expect(body).toContain("blockers.meterReadings === 0");
  });

  it("says in the dialog that the ownership rows go with it", () => {
    const page = readFileSync("src/app/(dashboard)/machines/page.tsx", "utf8");
    expect(page).toContain('t("ui.theOwnershipRowsGoWithAMachineThatHasNoHistory")');
    const ar = readFileSync("src/i18n/ar.json", "utf8");
    expect(ar).toContain("بتتشال بسجل الملكية بتاعها");
  });
});
