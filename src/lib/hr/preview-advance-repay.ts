import { previewInRollback } from "@/lib/preview";
import { repayAdvance } from "@/lib/services/hr/loan-advance-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What recording a cash repayment of an advance will do, before it does it.
 *
 * The employee hands the money back: the box goes up by the advance's amount, a
 * receipt voucher is written, and the advance closes as settled so payroll stops
 * deducting it. The figures come from the same repay running in a transaction
 * the window throws away.
 */
export async function previewAdvanceRepay(options: {
  advanceId: string;
  actorId: string;
  notes?: string;
  treasuryId?: string | null;
}): Promise<ImpactPreview> {
  const { advanceId, actorId, notes, treasuryId } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.employeeAdvance.findUnique({
      where: { id: advanceId },
      include: { Employee: { select: { fullName: true, fullNameAr: true, code: true } } },
    });
    if (!before) throw new Error("طلب السلفة غير موجود");

    const amount = Math.round(Number(before.amount || 0) * 100) / 100;
    const treasury = treasuryId
      ? await tx.treasury.findFirst({
          where: { id: treasuryId, companyId: before.companyId },
          select: { id: true, name: true, currentBalance: true },
        })
      : await tx.treasury.findFirst({
          where: { companyId: before.companyId, isActive: true },
          orderBy: { isDefault: "desc" },
          select: { id: true, name: true, currentBalance: true },
        });

    const result = await repayAdvance(advanceId, actorId, notes, {
      treasuryId: treasuryId ?? before.treasuryAccountId ?? null,
      client: tx as never,
    });

    const treasuryAfter = treasury
      ? await tx.treasury.findUnique({ where: { id: treasury.id }, select: { currentBalance: true } })
      : null;
    const receipt = await tx.treasuryTransaction.findFirst({
      where: { advanceId, voucherType: "RECEIPT" },
      orderBy: { createdAt: "desc" },
      select: { voucherNumber: true, amount: true, balanceAfter: true },
    });

    const balanceBefore = Number(treasury?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore + amount);

    return {
      kind: "سداد نقدي لسلفة موظف",
      reference: before.Employee?.code ? String(before.Employee.code) : null,
      party: {
        label: "الموظف",
        name: before.Employee?.fullNameAr || before.Employee?.fullName || "الموظف",
      },
      amounts: [
        { label: "المبلغ المستلم نقداً", value: amount, emphasis: true },
        { label: "رصيد الخزينة قبل", value: balanceBefore },
        { label: "رصيد الخزينة بعد", value: balanceAfter },
      ],
      effects: [
        { label: "الخزينة", before: balanceBefore, after: balanceAfter },
        {
          label: "سند الاستلام",
          before: "لا يوجد",
          after: receipt?.voucherNumber ?? (result ? "سند استلام جديد" : "لا يوجد"),
        },
        { label: "حالة السلفة", before: before.status, after: String(result?.status ?? "COMPLETED") },
        {
          label: "خصم الرواتب",
          before: "مجدول",
          after: "اتقفلت — مش هتتخصم",
          note: "السلفة المسددة نقداً مبتدخلش كشف الرواتب",
        },
      ],
      journal: null,
      warnings: [],
    };
  });
}
