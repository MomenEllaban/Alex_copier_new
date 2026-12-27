import { previewInRollback } from "@/lib/preview";
import { lockPayrollRun } from "@/lib/services/hr/payroll-service";
import { PAYROLL_JE_REF } from "@/lib/hr-payroll-journal";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What locking a payroll sheet will do, before it does it.
 *
 * Locking is the step that turns the approved sheet into a posted liability: the
 * advances and loan installments it consumes are taken off the employees' open
 * balances, the sheet's entry is written, and the month is closed to
 * recalculation. No cash moves here — paying is the next step — and the window
 * says so rather than leaving the reader to guess.
 */
export async function previewLockPayrollRun(runId: string, actorId: string): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.payrollRun.findUnique({ where: { id: runId }, include: { Period: true, Items: true } });
    if (!before) throw new Error("كشف الرواتب غير موجود");

    const result = await lockPayrollRun(runId, actorId, tx as never);

    const entry = await tx.journalEntry.findFirst({
      where: { companyId: before.companyId, referenceType: PAYROLL_JE_REF, referenceId: runId },
      select: { items: { select: { debit: true, credit: true, account: { select: { name: true } } } } },
    });

    const advances = Math.round(Number(before.totalAdvances || 0) * 100) / 100;
    const loanInstallments = Math.round(Number(before.totalLoanInstallments || 0) * 100) / 100;

    return {
      kind: "قفل كشف الرواتب",
      reference: before.Period ? `${before.Period.month}/${before.Period.year}` : null,
      party: null,
      amounts: [
        { label: "صافي الكشف", value: Math.round(Number(before.totalNet || 0) * 100) / 100, emphasis: true },
        { label: "سلف هتتخصم من أرصدة الموظفين", value: advances },
        { label: "أقساط سلف هتتقفل", value: loanInstallments },
      ],
      effects: [
        { label: "حالة الكشف", before: before.status, after: result?.run?.status ?? "LOCKED" },
        {
          label: "السلف المفتوحة للموظفين",
          before: advances,
          after: 0,
          note: "بتتخصم من رصيد السلفة وتتحول لمدفوعة",
        },
        { label: "قيد الكشف", before: "لا يوجد", after: entry ? "قيد جديد (رقمه بيتحدد عند الحفظ)" : "لا يوجد" },
        { label: "الخزينة", before: "بدون تغيير", after: "بدون تغيير", note: "الصرف خطوة تانية بعد القفل" },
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
        ...(Number(before.Items?.length ?? 0) === 0 ? ["الكشف مفيهوش موظفين — مفيش حاجة هتتقفل"] : []),
        "بعد القفل مينفعش تعيد احتساب الشهر. لو محتاج تعديل، الغي الكشف وأعد حسابه.",
      ],
    };
  });
}
