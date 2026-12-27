import { previewInRollback } from "@/lib/preview";
import { disbursePayrollRun } from "@/lib/services/hr/payroll-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What paying a payroll sheet will do, before it does it.
 *
 * Disbursing is the step that moves cash: the box goes down by the sheet's net,
 * a payment voucher appears in the voucher list, and the payout entry clears the
 * salaries payable. The preview runs the same disbursePayrollRun inside a
 * transaction it throws away and reads the treasury, the voucher and the entry
 * back from it — so the numbers are the save's, not a second guess.
 */
export async function previewDisbursePayrollRun(
  options: {
    runId: string;
    actorId: string;
    treasuryId?: string | null;
    overdraft?: { confirmInsufficientBalance?: boolean; insufficientBalanceReason?: string };
  },
): Promise<ImpactPreview> {
  const { runId, actorId, treasuryId, overdraft } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.payrollRun.findUnique({
      where: { id: runId },
      include: { Period: true },
    });
    if (!before) throw new Error("كشف الرواتب غير موجود");

    const amount = Math.round(Number(before.totalNet || 0) * 100) / 100;
    const treasuryBefore = treasuryId
      ? await tx.treasury.findFirst({
          where: { id: treasuryId, companyId: before.companyId },
          select: { id: true, name: true, currentBalance: true },
        })
      : await tx.treasury.findFirst({
          where: { companyId: before.companyId, isActive: true },
          orderBy: { isDefault: "desc" },
          select: { id: true, name: true, currentBalance: true },
        });

    // A preview cannot refuse on the balance: the whole point of showing it is
    // that the reader decides. It posts with its own marker acceptance — the
    // transaction is thrown away, so no approval row survives — and reports the
    // shortfall as a warning line the reader answers when they confirm.
    const previewOverdraft = options.overdraft?.confirmInsufficientBalance
      ? options.overdraft
      : {
          confirmInsufficientBalance: true,
          insufficientBalanceReason: options.overdraft?.insufficientBalanceReason ?? "معاينة — السبب بيتكتب عند التأكيد",
        };

    const result = await disbursePayrollRun({
      runId,
      actorId,
      treasuryId: treasuryId ?? undefined,
      overdraft: previewOverdraft,
      client: tx as never,
    });

    const treasuryAfter = treasuryBefore
      ? await tx.treasury.findUnique({ where: { id: treasuryBefore.id }, select: { currentBalance: true } })
      : null;
    const voucher = await tx.treasuryTransaction.findFirst({
      where: { payrollRunId: runId },
      select: { voucherNumber: true, amount: true, balanceAfter: true },
      orderBy: { createdAt: "desc" },
    });

    const balanceBefore = Number(treasuryBefore?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore - amount);

    return {
      kind: "صرف كشف الرواتب",
      reference: before.Period ? `${before.Period.month}/${before.Period.year}` : null,
      party: null,
      amounts: [
        { label: "صافي الرواتب المصروف", value: amount, emphasis: true },
        { label: "رصيد الخزينة قبل", value: balanceBefore },
        { label: "رصيد الخزينة بعد", value: balanceAfter },
      ],
      effects: [
        { label: "الخزينة", before: balanceBefore, after: balanceAfter },
        {
          label: "إذن الصرف",
          before: "لا يوجد",
          after: voucher?.voucherNumber ?? (result ? "إذن صرف جديد" : "لا يوجد"),
        },
        {
          label: "مستحقات الرواتب",
          before: amount,
          after: 0,
          note: "بتتسدد بالكامل بالقيد",
        },
        { label: "حالة الكشف", before: before.status, after: result?.run?.status ?? "LOCKED" },
      ],
      journal: result?.journalEntry?.entryNumber
        ? {
            label: "قيد الصرف",
            total: amount,
            lines: [
              { account: "مستحقات الرواتب", debit: amount, credit: 0 },
              { account: "حساب الخزينة", debit: 0, credit: amount },
            ],
          }
        : null,
      warnings: [
        ...(balanceAfter < 0
          ? [
              `الخزينة هتبقى سالبة بعد الصرف (${balanceAfter}) — النظام بيسمح بالرصيد السالب، والسبب هيتسجل في سجل الاعتمادات.`,
            ]
          : []),
      ],
    };
  });
}
