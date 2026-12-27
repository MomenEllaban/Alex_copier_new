import { previewInRollback } from "@/lib/preview";
import { requestAdvance } from "@/lib/services/hr/loan-advance-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What recording a new advance will do, before it does it.
 *
 * Recording an advance from the back office pays it in the same step: the money
 * leaves the treasury, a payment voucher is written, and the amount is scheduled
 * for deduction over the coming months. The window shows all three with the
 * save's own numbers — the schedule included, because the months it lands on are
 * what the accountant is really deciding.
 */
export async function previewAdvanceCreate(options: {
  companyId: string;
  employeeId: string;
  amount: number;
  deductMonth: number;
  deductYear: number;
  reason: string;
  actorId: string;
  treasuryId?: string | null;
}): Promise<ImpactPreview> {
  const { companyId, employeeId, amount, deductMonth, deductYear, reason, actorId, treasuryId } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: employeeId },
      select: { fullName: true, fullNameAr: true, code: true, companyId: true },
    });
    if (!employee) throw new Error("الموظف غير موجود");

    const treasury = treasuryId
      ? await tx.treasury.findFirst({
          where: { id: treasuryId, companyId },
          select: { id: true, name: true, currentBalance: true },
        })
      : await tx.treasury.findFirst({
          where: { companyId, isActive: true },
          orderBy: { isDefault: "desc" },
          select: { id: true, name: true, currentBalance: true },
        });

    const created = await requestAdvance({
      companyId,
      employeeId,
      amount,
      deductMonth,
      deductYear,
      reason,
      actorId,
      treasuryId: treasuryId ?? null,
      client: tx as never,
    });

    const treasuryAfter = treasury
      ? await tx.treasury.findUnique({ where: { id: treasury.id }, select: { currentBalance: true } })
      : null;
    const voucher = await tx.treasuryTransaction.findFirst({
      where: { advanceId: created?.id ?? "" },
      select: { voucherNumber: true },
      orderBy: { createdAt: "desc" },
    });

    const value = Math.round(Number(amount || 0) * 100) / 100;
    const balanceBefore = Number(treasury?.currentBalance ?? 0);
    const balanceAfter = Number(treasuryAfter?.currentBalance ?? balanceBefore - value);
    const createdSchedules =
      (created as unknown as { Schedules?: { month: number; year: number; amount: number }[] })?.Schedules ?? [];
    const schedules = createdSchedules.map((s) => ({
      month: s.month,
      year: s.year,
      amount: Math.round(Number(s.amount || 0) * 100) / 100,
    }));

    return {
      kind: "تسجيل سلفة موظف",
      reference: employee.code ? String(employee.code) : null,
      party: { label: "الموظف", name: employee.fullNameAr || employee.fullName || "الموظف" },
      amounts: [
        { label: "مبلغ السلفة", value, emphasis: true },
        { label: "رصيد الخزينة قبل", value: balanceBefore },
        { label: "رصيد الخزينة بعد", value: balanceAfter },
        { label: "عدد أشهر الخصم", value: schedules.length || 1, format: "count" },
      ],
      effects: [
        { label: "الخزينة", before: balanceBefore, after: balanceAfter },
        {
          label: "إذن الصرف",
          before: "لا يوجد",
          after: voucher?.voucherNumber ?? "إذن صرف جديد",
          note: "السلفة بتتصرف في نفس لحظة تسجيلها",
        },
        { label: "حالة السلفة", before: "—", after: "معتمدة ومصروفة" },
        {
          label: "خصم الرواتب",
          before: "—",
          after:
            schedules.length > 0
              ? schedules.map((s) => `${s.month}/${s.year}: ${s.amount}`).join(" · ")
              : `${deductMonth}/${deductYear}: ${value}`,
          note: "بيتخصم من كشوف الرواتب بالأشهر دي لحد ما تتسدد",
        },
      ],
      journal: null,
      warnings: [
        ...(balanceAfter < 0
          ? [
              `الخزينة هتبقى سالبة بعد الصرف (${balanceAfter}) — النظام بيسمح بالرصيد السالب، والسبب هيتسجل في سجل الاعتمادات.`,
            ]
          : []),
        ...(schedules.length > 1
          ? [`المبلغ موزّع على ${schedules.length} أشهر عشان ما يتعداش حد الخصم الشهري من الراتب.`]
          : []),
      ],
    };
  });
}
