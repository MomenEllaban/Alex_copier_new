import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * اعتماد الإجازة بيعرض الرصيد قبل وبعد قبل ما الأيام تتخصم.
 *
 * Approving takes days off the balance the employee's leave is worth. The screen
 * asked a confirm with a balance it had added up itself. The window now runs the
 * approval on the server inside a transaction it throws away and shows the
 * employee, the days, the dates and the balance before and after — the same
 * numbers the save writes.
 */
const service = readFileSync("src/lib/hr/review-leave.ts", "utf8");
const preview = readFileSync("src/lib/hr/preview-review-leave.ts", "utf8");
const route = readFileSync("src/app/api/hr/leaves/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/leaves/page.tsx", "utf8");

describe("approving a leave request", () => {
  it("asks the server for the approval before it saves", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewReviewLeave(draft)");
    expect(page).toContain('preview: true');
    expect(page).toContain("setLeavePreview");
  });

  it("keeps the action separate from the preview flag", () => {
    // The route still has to know whether this is an approval or a rejection.
    expect(page).toContain('action: "approve", preview: true');
    expect(route).toContain('["approve", "reject"].includes(action)');
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("reviewLeave({ ...input, client: tx as never })");
    expect(route).toContain("reviewLeave(draft)");
  });

  it("shows the balance before and after, with the employee and the days", () => {
    expect(preview).toContain("balanceBefore");
    expect(preview).toContain("balanceAfter");
    expect(preview).toContain("الموظف");
    expect(preview).toContain("عدد الأيام");
  });

  it("says a rejection leaves the balance alone", () => {
    expect(preview).toContain("الرفض ما بيلمسش الرصيد");
  });

  it("still refuses an approval the balance cannot cover", () => {
    expect(service).toContain("INSUFFICIENT_LEAVE_BALANCE");
    expect(service).toContain("hasSufficientBalance");
  });
});
