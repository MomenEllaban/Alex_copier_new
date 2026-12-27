import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل سلفة اتصرفت بيحرك فلوس، فبيتعرض قبل الحفظ.
 *
 * Editing a paid advance can change the amount, the treasury or the employee —
 * and then the payout is reversed and posted again, with a new voucher and a new
 * balance. Even a change that touches none of those rewrites the voucher's
 * description and date. So an edit opens the same window as a create.
 */
const preview = readFileSync("src/lib/hr/preview-advance-edit.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");
const route = readFileSync("src/app/api/hr/advances/route.ts", "utf8");

describe("editing an advance", () => {
  it("asks the server for the effect before it saves", () => {
    expect(route).toContain('action === "preview-edit"');
    expect(route).toContain("previewAdvanceEdit(");
    expect(page).toContain('action: "preview-edit"');
  });

  it("says whether the payout is re-posted or only its description changes", () => {
    expect(preview).toContain("بيتعكس وبعدين إذن جديد");
    expect(preview).toContain("بيفضل زي ما هو — بيتغير البيان بس");
    expect(preview).toContain("المبلغ القديم بيرجع والمبلغ الجديد بيتصرف");
  });

  it("runs the update on the preview's own transaction", () => {
    expect(preview).toContain("client: tx as never");
  });
});
