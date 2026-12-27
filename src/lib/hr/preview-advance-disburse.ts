import { previewInRollback } from "@/lib/preview";
import { disburseAdvance } from "@/lib/services/hr/loan-advance-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What paying an employee's advance will do, before it does it.
 *
 * The advance was created with its cash already out of the box in most cases;
 * this window covers the other one — an advance that is approved (or still
 * pending) and has not been paid yet. Pressing the button takes the amount out
 * of the treasury, writes a payment voucher, and marks the advance paid so the
 * button stops offering the same money twice.
 *
 * The figures come from running that same disburse inside a transaction this
 * window throws away, so the voucher and the balance shown are the ones the save
 * will write.
 */
export async function previewAdvanceDisburse(options: {
  advanceId: string;
  actorId: string;
  treasuryId?: string | null;
}): Promise<ImpactPreview> {
  const { advanceId, actorId, treasuryId } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const before = await tx.employeeAdvance.findUnique({
      where: { id: advanceId },
      include: { Employee: { select: { fullName: true, fullNameAr: true, code: true } } },
    });
    if (!before) throw new Error("طلب السلفة غير موجود");

    const amount = Math.round(Number(before.amount || 0) * 100) / 100;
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

    const result = await disburseAdvance(
      advanceId,
      actorId,
      undefined,
      treasuryId ?? before.treasuryAccountId ?? undefined,
      tx as never,
    );

    const treasuryAfter = treasuryBefore
      ? await tx.treasury.findUnique({ where: { id: treasuryBefore.id }, select: { currentBalance: true } })
      : null;
    const voucher = await tx.treasuryTransaction.findFirst({
      where: { advanceId },
      select: { voucherNumber: true, amount: true, balanceAfter: true },
      orderBy: { createdAt: "desc" },
    });

    const balanceBefore = Number(treasuryBefore?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore - amount);
    const employeeName = before.Employee?.fullNameAr || before.Employee?.fullName || "الموظف";

    return {
      kind: "صرف سلفة موظف",
      reference: before.Employee?.code ? String(before.Employee.code) : null,
      party: { label: "الموظف", name: employeeName },
      amounts: [
        { label: "مبلغ السلفة المصروف", value: amount, emphasis: true },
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
          label: "حالة السلفة",
          before: before.status,
          after: String(result?.status ?? "APPROVED"),
          note: "بتتسجل مصروفة بتاريخ وطريقة الصرف، فمش هيتعرض صرفها تاني",
        },
        {
          label: "سلف وعهد الموظفين",
          before: 0,
          after: amount,
          note: "بتزيد بمبلغ السلفة على حساب الموظف",
        },
      ],
      journal: null,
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
