import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الحذف بيتاح للحركة اللي ما اترحلتش بس، والكلام ده مكتوب قبل الضغط.
 *
 * Main's condition (28/12): a delete may only ever reach a movement that booked
 * nothing, and the dialog has to say that in words. A confirmed movement is money
 * that already moved, so it is refused — and the dialog tells the accountant that
 * no entry and no expense is affected before he presses.
 */
const route = readFileSync("src/app/api/workshop-daily/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");
const ar = JSON.parse(readFileSync("src/i18n/ar.json", "utf8"));
const en = JSON.parse(readFileSync("src/i18n/en.json", "utf8"));

describe("deleting a workshop movement", () => {
  it("only deletes a pending movement in an open day", () => {
    expect(route).toContain('deleteMany({\n      where: { id, status: "PENDING", book: { status: "OPEN" } },');
  });

  it("refuses a movement that was already confirmed", () => {
    expect(route).toContain("ALREADY_HANDLED");
  });

  it("says before the press that nothing was posted", () => {
    expect(page).toContain('t("ui.theMovementWasNeverPosted")');
    expect(ar.ui.theMovementWasNeverPosted).toContain("مفيش قيد ولا مصروف");
    expect(en.ui.theMovementWasNeverPosted).toBeTruthy();
  });
});
