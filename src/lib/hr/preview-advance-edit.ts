import { previewInRollback } from "@/lib/preview";
import { updateAdvance } from "@/lib/services/hr/loan-advance-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing an advance will do, before it does it.
 *
 * Editing an advance that was already paid can move money: changing the amount,
 * the treasury or the employee reverses the payout and posts a new one, and even
 * a change that touches none of those rewrites the voucher's description and
 * date. So the window shows the reversal and the new voucher with the balance
 * either side, from the same update running in a transaction it throws away.
 */
export async function previewAdvanceEdit(options: {
  advanceId: string;
  actorId: string;
  data: {
    employeeId?: string;
    treasuryId?: string | null;
    amount?: number;
    reason?: string;
    deductMonth?: number;
    deductYear?: number;
    requestDate?: Date | null;
    force?: boolean;
  };
}): Promise<ImpactPreview> {
  const { advanceId, actorId, data } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.employeeAdvance.findUnique({
      where: { id: advanceId },
      include: { Employee: { select: { fullName: true, fullNameAr: true, code: true } } },
    });
    if (!before) throw new Error("طلب السلفة غير موجود");

    const treasury = await tx.treasury.findFirst({
      where: { companyId: before.companyId, isActive: true },
      orderBy: { isDefault: "desc" },
      select: { id: true, name: true, currentBalance: true },
    });
    const payout = await tx.treasuryTransaction.findFirst({
      where: { advanceId, voucherType: "PAYMENT", status: "POSTED" },
      orderBy: { createdAt: "desc" },
      select: { id: true, voucherNumber: true, amount: true, treasuryId: true, employeeId: true },
    });

    const result = await updateAdvance(advanceId, actorId, { ...data, client: tx as never });

    const treasuryAfter = treasury
      ? await tx.treasury.findUnique({ where: { id: treasury.id }, select: { currentBalance: true } })
      : null;
    const newPayout = await tx.treasuryTransaction.findFirst({
      where: { advanceId, voucherType: "PAYMENT", status: "POSTED", reversedTransactionId: null },
      orderBy: { createdAt: "desc" },
      select: { voucherNumber: true, amount: true },
    });

    const amountBefore = Math.round(Number(before.amount || 0) * 100) / 100;
    const amountAfter = Math.round(Number(data.amount ?? before.amount ?? 0) * 100) / 100;
    const balanceBefore = Number(treasury?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore);
    const reposted =
      Boolean(payout) &&
      (Math.abs(Number(payout?.amount ?? 0) - amountAfter) > 0.005 ||
        (data.treasuryId !== undefined && data.treasuryId !== payout?.treasuryId) ||
        (data.employeeId !== undefined && data.employeeId !== payout?.employeeId));

    return {
      kind: "تعديل سلفة موظف",
      reference: before.Employee?.code ? String(before.Employee.code) : null,
      party: {
        label: "الموظف",
        name: before.Employee?.fullNameAr || before.Employee?.fullName || "الموظف",
      },
      amounts: [
        { label: "المبلغ بعد التعديل", value: amountAfter, emphasis: true },
        { label: "رصيد الخزينة قبل", value: balanceBefore },
        { label: "رصيد الخزينة بعد", value: balanceAfter },
      ],
      effects: [
        { label: "مبلغ السلفة", before: amountBefore, after: amountAfter },
        {
          label: "شهر الخصم",
          before: `${before.deductMonth ?? "—"}/${before.deductYear ?? "—"}`,
          after: `${data.deductMonth ?? before.deductMonth ?? "—"}/${data.deductYear ?? before.deductYear ?? "—"}`,
        },
        {
          label: "إذن الصرف",
          before: payout?.voucherNumber ?? "لا يوجد",
          after: reposted
            ? `بيتعكس وبعدين إذن جديد${newPayout?.voucherNumber ? ` (${newPayout.voucherNumber})` : ""}`
            : "بيفضل زي ما هو — بيتغير البيان بس",
          note: reposted ? "لأن المبلغ أو الخزينة أو الموظف اتغيروا" : undefined,
        },
        {
          label: "الخزينة",
          before: balanceBefore,
          after: balanceAfter,
          note: reposted ? "المبلغ القديم بيرجع والمبلغ الجديد بيتصرف" : "بدون حركة",
        },
        {
          label: "خصم الرواتب",
          before: "مجدول",
          after: "بيتجدول من جديد على المبلغ الجديد",
        },
      ],
      journal: null,
      warnings: [
        ...(balanceAfter < 0 && reposted
          ? [`الخزينة هتبقى سالبة بعد إعادة الصرف (${balanceAfter}) — النظام بيسمح بالرصيد السالب، والسبب هيتسجل.`]
          : []),
      ],
    };
  });
}
