import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * طلب الإجازة بيسأل قبل ما يتكتب.
 *
 * The request itself moves no balance, but it books a period against the employee
 * and it is what payroll later reads. It used to be written straight through: the
 * request appeared in the list with nothing before it.
 */
const route = readFileSync("src/app/api/hr/leaves/route.ts", "utf8");
const preview = readFileSync("src/lib/hr/preview-create-leave.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/leaves/page.tsx", "utf8");

describe("a new leave request", () => {
  it("asks the server before it is written", () => {
    expect(route).toContain("if (body.preview === true)");
    expect(route).toContain("previewCreateLeave({");
    expect(page).toContain("preview: true");
    expect(page).toContain("setCreatePreview(previewData)");
  });

  it("names the balance the days come off, and where it stands now", () => {
    expect(preview).toContain("LEAVE_BALANCE_BY_CATEGORY");
    expect(preview).toContain("رصيد الإجازة");
    expect(preview).toContain("الأيام بتتخصم من الرصيد وقت الاعتماد");
  });

  it("decides sufficiency with the rule the approval uses", () => {
    // Not a second opinion: the same helper, so the window cannot say «كافي»
    // while the approval refuses.
    expect(preview).toContain("hasSufficientBalance(");
    expect(preview).toContain("enough.shortage");
  });
});
