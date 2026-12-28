import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل الماكينة بيعرض المالك اللي هتنتقل ليه قبل الحفظ.
 *
 * The create writes an ownership row for the first owner, but the edit moved the
 * machine to another customer with no row at all — the trail had a hole exactly
 * where the machine changed hands. The edit now writes that row inside a
 * transaction, and the window shows the owner before and after, the status, the
 * prices and that the ownership row is written.
 */
const preview = readFileSync("src/lib/machines/preview-update-machine.ts", "utf8");
const route = readFileSync("src/app/api/machines/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/machines/page.tsx", "utf8");

describe("editing a machine", () => {
  it("asks the server before the edit is saved", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewUpdateMachine");
    expect(page).toContain("if (!previewShown)");
  });

  it("writes the ownership row the create already writes", () => {
    expect(route).toContain("machineOwnerHistory.create");
    expect(route).toContain("ownerChanged");
    expect(route).toContain('transactionType: "TRANSFER"');
  });

  it("shows the owner before and after and says a row is written", () => {
    expect(preview).toContain("المالك");
    expect(preview).toContain("هيتكتب سطر ملكية جديد");
    expect(preview).toContain("السطور القديمة بتفضل زي ما هي");
  });

  it("runs the save's own update inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("db.machine.update(");
  });
});
