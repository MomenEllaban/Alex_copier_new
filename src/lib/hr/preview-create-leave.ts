import { prisma } from "@/lib/prisma";
import { previewInRollback } from "@/lib/preview";
import { LEAVE_BALANCE_BY_CATEGORY } from "@/lib/hr/review-leave";
import { hasSufficientBalance } from "@/lib/hr/leave-engine";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What asking for a leave will do, before it is asked for.
 *
 * A request does not move a balance by itself — approval does — but it books a
 * period against the employee and it is what payroll later reads. The window says
 * which balance the days will come off, what it stands at now, and what it will
 * read once the request is approved, so the days are never asked for blind.
 */
export type PreviewCreateLeaveInput = {
  employeeId: string;
  category: string;
  startDate: Date;
  endDate: Date;
  daysCount: number;
};

export async function previewCreateLeave(input: PreviewCreateLeaveInput): Promise<ImpactPreview> {
  const employee = await prisma.employee.findUnique({
    where: { id: input.employeeId },
    select: {
      fullName: true,
      fullNameAr: true,
      code: true,
      annualLeaveBalance: true,
      sickLeaveBalance: true,
      emergencyLeaveBalance: true,
    },
  });

  const name = employee?.fullNameAr || employee?.fullName || "—";
  const category = LEAVE_BALANCE_BY_CATEGORY[input.category] ?? LEAVE_BALANCE_BY_CATEGORY.ANNUAL;
  const before = employee ? Number((employee as Record<string, unknown>)[category.field] ?? 0) : 0;
  // The same rule the approval uses decides whether the days are covered, so the
  // window cannot say «كافي» while the approval refuses.
  const enough = hasSufficientBalance(
    { opening: before, used: 0, pending: 0, adjustment: 0 },
    input.daysCount,
  );
  const after = Math.round((before - input.daysCount) * 100) / 100;

  return {
    kind: "طلب إجازة جديد",
    reference: employee?.code ?? undefined,
    party: { label: "الموظف", name },
    amounts: [
      { label: "عدد الأيام", value: input.daysCount, format: "count", emphasis: true },
      { label: `رصيد الإجازة ${category.label} الآن`, value: before, format: "count" },
    ],
    effects: [
      {
        label: `رصيد الإجازة ${category.label}`,
        before,
        after,
        format: "count",
        note: "الأيام بتتخصم من الرصيد وقت الاعتماد، مش وقت الطلب",
      },
      {
        label: "الفترة",
        before: "—",
        after: `${formatEgyptDateDDMMYYYY(input.startDate)} — ${formatEgyptDateDDMMYYYY(input.endDate)}`,
      },
      {
        label: "حالة الطلب",
        before: "—",
        after: "بانتظار المراجعة",
      },
    ],
    warnings:
      enough.sufficient
        ? []
        : [`الرصيد مش كافي: ناقص ${enough.shortage} يوم، والاعتماد هيترفض لحد ما الرصيد يتظبط.`],
  };
}
