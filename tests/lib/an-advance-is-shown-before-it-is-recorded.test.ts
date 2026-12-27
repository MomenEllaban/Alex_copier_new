import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تسجيل سلفة بيعرض الصرف والجدولة قبل الحفظ.
 *
 * Recording an advance from the back office pays it in the same step and spreads
 * the deduction over the coming months. The form used to ask a yes/no question
 * that named the amount and the box; it now opens the impact window with the
 * payout, the voucher and the months, computed by the same create inside a
 * transaction that is rolled back.
 */
const preview = readFileSync("src/lib/hr/preview-advance-create.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");
const route = readFileSync("src/app/api/hr/advances/route.ts", "utf8");

describe("recording an advance", () => {
  it("asks the server for the effect before it saves", () => {
    expect(route).toContain('body.action === "preview-create"');
    expect(route).toContain("previewAdvanceCreate(");
    expect(page).toContain('action: "preview-create"');
    expect(page).toContain("setAdvCreatePreview(");
  });

  it("shows the payout, the voucher and the deduction months", () => {
    expect(preview).toContain('label: "إذن الصرف"');
    expect(preview).toContain('label: "خصم الرواتب"');
    expect(preview).toContain("السلفة بتتصرف في نفس لحظة تسجيلها");
    expect(preview).toContain("schedules.map");
  });

  it("runs the create on the preview's own transaction", () => {
    expect(preview).toContain("client: tx as never");
  });

  it("says a cancelled advance that was paid was paid and reversed", () => {
    const strings = (JSON.parse(readFileSync("src/i18n/ar.json", "utf8")) as { ui: Record<string, string> }).ui;
    expect(strings["paidThenReversed"]).toContain("اتصرفت واتعكست");
    expect(page).toContain('t("ui.paidThenReversed")');
  });
});
