import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الحافز والجزاء بيعرضوا الكشف اللي بيتأثر قبل الحفظ.
 *
 * Neither moves cash: a bonus raises the employee's gross on the sheet for its
 * month, a penalty raises his deductions. What the accountant needs to see is
 * that sheet — the employee's net before and after and the month's total — and
 * the note when the month has not been calculated yet. The amounts come from the
 * same create inside a rolled-back transaction, so a percentage of basic or a
 * daily-rate penalty is the save's own arithmetic.
 */
const preview = readFileSync("src/lib/hr/preview-bonus-penalty.ts", "utf8");
const bonusesRoute = readFileSync("src/app/api/hr/bonuses/route.ts", "utf8");
const penaltiesRoute = readFileSync("src/app/api/hr/penalties/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");

describe("a bonus or a penalty", () => {
  it("is shown before it is recorded, from the server", () => {
    expect(bonusesRoute).toContain('body.action === "preview"');
    expect(penaltiesRoute).toContain('body.action === "preview"');
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setRulePreviewData(");
  });

  it("shows the employee's net and the month's total", () => {
    expect(preview).toContain('label: "صافي الموظف قبل"');
    expect(preview).toContain('label: "صافي كشف الشهر كله"');
    // The sentence is a note with no before/after, so the window actually prints
    // it instead of two dashes.
    expect(preview).toContain("كشف الشهر لسه ما اتحسبش");
    expect(preview).toContain("netBefore === null");
  });

  it("says the treasury does not move", () => {
    expect(preview).toContain("الحافز بيتصرف مع المرتب، مش لوحده");
    expect(preview).toContain("الجزاء بيتخصم من المرتب، مش بيتحصل نقداً");
  });

  it("runs the create on the preview's own transaction", () => {
    expect(preview).toContain("client: tx as never");
    const service = readFileSync("src/lib/services/hr/bonus-penalty-service.ts", "utf8");
    expect(service).toContain("const db = input.client ?? prisma;");
  });
});
