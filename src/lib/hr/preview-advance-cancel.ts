import { previewInRollback } from "@/lib/preview";
import { cancelAdvance } from "@/lib/services/hr/loan-advance-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What cancelling an advance will do, before it does it.
 *
 * Cancelling an advance that was already paid is not a delete: the payout has to
 * be reversed so the cash comes back into the box, and the advance is marked
 * cancelled with the reason appended to it. The window shows the reversal and
 * the balance coming back, from the same cancel running in a transaction it
 * throws away.
 */
export async function previewAdvanceCancel(options: {
  advanceId: string;
  actorId: string;
  reason?: string;
}): Promise<ImpactPreview> {
  const { advanceId, actorId, reason } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.employeeAdvance.findUnique({
      where: { id: advanceId },
      include: { Employee: { select: { fullName: true, fullNameAr: true, code: true } } },
    });
    if (!before) throw new Error("طلب السلفة غير موجود");

    const amount = Math.round(Number(before.amount || 0) * 100) / 100;
    const treasury = await tx.treasury.findFirst({
      where: { companyId: before.companyId, isActive: true },
      orderBy: { isDefault: "desc" },
      select: { id: true, name: true, currentBalance: true },
    });
    const payout = await tx.treasuryTransaction.findFirst({
      where: { advanceId, voucherType: "PAYMENT", status: "POSTED" },
      orderBy: { createdAt: "desc" },
      select: { id: true, voucherNumber: true, reversedTransactionId: true },
    });

    const result = await cancelAdvance(advanceId, actorId, reason, tx as never);

    const treasuryAfter = treasury
      ? await tx.treasury.findUnique({ where: { id: treasury.id }, select: { currentBalance: true } })
      : null;
    const reversal = await tx.treasuryTransaction.findFirst({
      where: { advanceId, voucherType: "RECEIPT" },
      orderBy: { createdAt: "desc" },
      select: { voucherNumber: true, amount: true, balanceAfter: true },
    });

    const balanceBefore = Number(treasury?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore + amount);
    const wasPaid = Boolean(before.disbursedAt && payout && !payout.reversedTransactionId);

    return {
      kind: "إلغاء سلفة موظف",
      reference: before.Employee?.code ? String(before.Employee.code) : null,
      party: {
        label: "الموظف",
        name: before.Employee?.fullNameAr || before.Employee?.fullName || "الموظف",
      },
      amounts: [
        { label: "مبلغ السلفة الملغاة", value: amount, emphasis: true },
        { label: "رصيد الخزينة قبل", value: balanceBefore },
        { label: "رصيد الخزينة بعد", value: balanceAfter },
      ],
      effects: [
        { label: "حالة السلفة", before: before.status, after: String(result?.status ?? "REJECTED") },
        wasPaid
          ? {
              label: "إذن الصرف الأصلي",
              before: payout?.voucherNumber ?? "إذن صرف",
              after: "بيتعكس بسند استلام",
            }
          : { label: "إذن الصرف", before: "لا يوجد", after: "لا يوجد" },
        wasPaid
          ? {
              label: "الخزينة",
              before: balanceBefore,
              after: balanceAfter,
              note: reversal?.voucherNumber
                ? `المبلغ بيرجع للخزينة بسند ${reversal.voucherNumber}`
                : "المبلغ بيرجع للخزينة",
            }
          : {
              label: "الخزينة",
              before: balanceBefore,
              after: balanceBefore,
              note: "السلفة دي ما اتصرفتش، فمفيش فلوس بترجع",
            },
        {
          label: "خصم الرواتب",
          before: "مجدول",
          after: "مش هيتخصم",
          note: "السلفة الملغاة مش بتدخل كشف الرواتب",
        },
      ],
      journal: null,
      warnings: [
        ...(reason ? [] : ["مفيش سبب مكتوب — السند هيتسجل بسبب عام «إلغاء سلفة موظف»."]),
        ...(before.payrollItemId ? ["السلفة مخصومة في كشف رواتب — الإلغاء هيتوقف."] : []),
      ],
    };
  });
}
