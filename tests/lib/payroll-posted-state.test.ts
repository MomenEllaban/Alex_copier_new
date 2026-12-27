import { describe, expect, it } from "vitest";
import { effectivePayrollStatus, isPayrollRunPosted, canLockPayrollRun, canApprovePayrollRun } from "@/lib/payroll-status";

/**
 * حالة الكشف بتتقرأ من عمود الحالة، والقيد بيتسأل عنه لوحده.
 *
 * This file used to pin the opposite: «has a journal entry» was read as LOCKED,
 * because approving posts the accrual and the payout step would not open on a
 * run that looked merely approved. That fixed the payout button and broke the
 * flow: every approved sheet displayed «مقفل · مرحّل», the lock step became
 * unreachable, and a sheet that was not closed was shown as closed. Momen chose
 * the flow calculate → approve → lock → pay with every step reachable (28/12),
 * so the status column is now read as it is, and the payout step asks
 * isPayrollRunPosted instead — which is the question it actually had.
 */
describe("a payroll sheet's state is its status column", () => {
  it("reads an approved run with an entry as approved", () => {
    const run = { status: "APPROVED", journalEntryId: "cmy1i885x002707lc850kedrr" };
    expect(effectivePayrollStatus(run)).toBe("APPROVED");
  });

  it("still knows the accrual is in the journal, which is what pay needs", () => {
    expect(isPayrollRunPosted({ status: "APPROVED", journalEntryId: "je-1" })).toBe(true);
    expect(isPayrollRunPosted({ status: "APPROVED", journalEntryId: null })).toBe(false);
  });

  it("keeps the lock step reachable on an approved run", () => {
    expect(canLockPayrollRun(effectivePayrollStatus({ status: "APPROVED", journalEntryId: "je-1" }))).toBe(true);
  });

  it("does not offer approve or lock twice", () => {
    expect(canApprovePayrollRun(effectivePayrollStatus({ status: "APPROVED", journalEntryId: "je-1" }))).toBe(false);
    expect(canLockPayrollRun(effectivePayrollStatus({ status: "LOCKED", journalEntryId: "je-1" }))).toBe(false);
  });

  it("keeps the normal steps open for a draft run", () => {
    expect(effectivePayrollStatus({ status: "DRAFT", journalEntryId: null })).toBe("DRAFT");
    expect(canApprovePayrollRun(effectivePayrollStatus({ status: "DRAFT", journalEntryId: null }))).toBe(true);
  });

  it("reads a locked run as locked", () => {
    expect(effectivePayrollStatus({ status: "LOCKED", journalEntryId: "je-1" })).toBe("LOCKED");
  });
});
