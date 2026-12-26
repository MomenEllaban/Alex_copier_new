import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * الزر مقفول يعني مقفول.
 *
 * A dialog that marks the reason required and tells the reader the button is
 * locked until it is written must actually disable the button. The guard behind
 * it always worked — the press did nothing — but a button that answers nothing
 * with no visible reason reads as a broken screen, and the tester reported it.
 *
 * One shared dialog serves every guarded delete, so the rule lives there; the
 * two hand-written dialogs that ask for a reason are pinned here too.
 */
describe("a dialog that asks for a reason locks its button", () => {
  const shared = readFileSync(join(process.cwd(), "src/components/GuardedDeleteDialog.tsx"), "utf8");
  const journal = readFileSync(join(process.cwd(), "src/components/accounting/JournalEntryDeleteDialog.tsx"), "utf8");
  const payroll = readFileSync(join(process.cwd(), "src/app/(dashboard)/hr/payroll/page.tsx"), "utf8");

  it("the shared guarded delete locks the confirm while the reason is too short", () => {
    expect(shared).toContain("disabled={busy || tooShort}");
    expect(shared).toContain('t("ui.theButtonStaysLockedUntilReason"');
  });

  it("the journal entry delete does the same, instead of failing after the press", () => {
    expect(journal).toContain("disabled={busy || tooShort}");
    expect(journal).toContain("الزر مقفول لحد ما تكتب سبب الحذف");
  });

  it("the payroll cancel-run dialog does the same", () => {
    expect(payroll).toContain("disabled={cancelBusy || cancelReason.trim().length < 3}");
    expect(payroll).toContain('t("ui.theButtonStaysLockedUntilReason", { p1: t("ui.reasonForCancelling") })');
  });

  it("the cancel dialog's second action is locked by the same rule", () => {
    expect(payroll).toContain("disabled={cancelBusy || cancelReason.trim().length < 3}");
    const reverse = payroll.slice(payroll.indexOf("handleCancelRun(true)"));
    expect(reverse.slice(0, 400)).toContain("cancelReason.trim().length < 3");
  });

  it("the payroll sheet delete goes through the shared dialog, so it is covered", () => {
    // «حذف الكشف» renders GuardedDeleteDialog with no minReasonLength override,
    // so it inherits the default rule rather than a weaker one of its own.
    const runDialog = payroll.slice(payroll.indexOf("<GuardedDeleteDialog"));
    expect(runDialog).toContain('title={t("ui.deleteTheRun")}');
    expect(runDialog.slice(0, 1200)).not.toContain("minReasonLength={0}");
  });
});
