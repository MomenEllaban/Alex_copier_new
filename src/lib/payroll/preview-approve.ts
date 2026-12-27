import { previewInRollback } from "@/lib/preview";
import { approvePayrollRun, ensurePayrollAccounts } from "@/lib/services/hr/payroll-service";
import { validatePayrollAccountMapping } from "@/lib/services/hr/hr-settings-service";
import { PAYROLL_JE_REF } from "@/lib/hr-payroll-journal";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What approving a payroll sheet will do, before it does it.
 *
 * Approving is the moment the sheet becomes a liability and its accrual reaches
 * the ledger, so the numbers here are the entry the save posts — not an estimate
 * of it. The preview runs the same approvePayrollRun inside a transaction it
 * throws away, and reads the run, the entry and the balances back from that
 * transaction.
 *
 * The accounts a company has not created yet are named as a warning rather than
 * refused: the save creates them on its way through, so refusing here would be
 * the preview lying about what the button does.
 */
export async function previewApprovePayrollRun(runId: string, actorId: string): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.payrollRun.findUnique({
      where: { id: runId },
      include: { Period: true },
    });
    if (!before) throw new Error("كشف الرواتب غير موجود");

    // The save creates the accounts a company is missing before it posts; the
    // preview creates them in its own transaction so it shows the entry the save
    // would post, and they disappear when the transaction is thrown away.
    const created = await ensurePayrollAccounts(before.companyId, tx as never);
    const mapping = await validatePayrollAccountMapping(before.companyId, { requireTreasury: false });
    const missing = mapping.isValid ? [] : mapping.missingAccounts;

    const after = await approvePayrollRun(runId, actorId, tx as never);

    const entry = await tx.journalEntry.findFirst({
      where: { companyId: before.companyId, referenceType: PAYROLL_JE_REF, referenceId: runId },
      select: {
        entryNumber: true,
        items: { select: { debit: true, credit: true, account: { select: { name: true } } } },
      },
    });

    const gross = Number(before.totalGross || 0);
    const net = Number(before.totalNet || 0);
    const withheld =
      Number(before.totalPenalties || 0) +
      Number(before.totalAbsenceDeductions || 0) +
      Number(before.totalLateDeductions || 0);
    const deductions =
      Number(before.totalAdvances || 0) +
      Number(before.totalLoanInstallments || 0) +
      withheld +
      Number(before.totalEmployeeInsurance || 0);

    return {
      kind: "اعتماد كشف الرواتب",
      reference: before.Period ? `${before.Period.month}/${before.Period.year}` : null,
      party: null,
      amounts: [
        { label: "إجمالي الرواتب", value: gross, emphasis: true },
        { label: "إجمالي الخصومات", value: deductions },
        { label: "صافي المستحق للموظفين", value: net },
      ],
      effects: [
        { label: "حالة الكشف", before: before.status, after: after.status },
        {
          label: "مستحقات الرواتب في الميزانية",
          before: 0,
          after: net,
          note: "تتحول من صفر إلى مستحق على الشركة",
        },
        {
          label: "قيد الاستحقاق",
          before: "لا يوجد",
          // The entry number is allocated inside the save's own transaction, so
          // the preview shows what it will be, not a number that a rolled-back
          // transaction happened to take (it read JE-2026-I65VV3D7 and the save
          // wrote JE-2026-HG0FUR1I).
          after: entry ? "قيد جديد (رقمه بيتحدد عند الحفظ)" : "قيد جديد",
        },
      ],
      journal: entry
        ? {
            label: "قيد اليومية",
            total: Math.round(entry.items.reduce((sum, line) => sum + Number(line.debit || 0), 0) * 100) / 100,
            lines: entry.items.map((line) => ({
              account: line.account?.name ?? "",
              debit: Number(line.debit || 0),
              credit: Number(line.credit || 0),
            })),
          }
        : null,
      warnings: [
        ...(created.length ? [`هيتم إنشاء حسابات ناقصة عند الاعتماد: ${created.join("، ")}`] : []),
        ...(missing.length ? [`لسه ناقص بعد الإنشاء: ${missing.join("، ")}`] : []),
        ...(Number(before.totalNet || 0) <= 0 ? ["صافي الكشف صفر أو أقل — مش هيتصرف منه شيء"] : []),
      ],
    };
  });
}
