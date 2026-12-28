import { previewInRollback } from "@/lib/preview";
import { LEAVE_BALANCE_BY_CATEGORY } from "@/lib/hr/review-leave";
import { hasSufficientBalance } from "@/lib/hr/leave-engine";
import { createLeaveRequest } from "@/lib/hr/create-leave";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What asking for a leave will do, before it is asked for.
 *
 * A request does not move a balance by itself — approval does — but it books a
 * period against the employee and it is what payroll later reads. The window says
 * which balance the days will come off, what it stands at now, and what it will
 * read once the request is approved, so the days are never asked for blind.
 *
 * The period, the day count and the overlap refusal come from the save itself:
 * this runs `createLeaveRequest` in a transaction it throws away and reads the row
 * it produced. Re-deciding those rules here would be a second implementation, and
 * a window that promises a request the save then refuses is worse than no window.
 */
export type PreviewCreateLeaveInput = {
  employeeId: string;
  category: string;
  startDate: Date;
  endDate: Date;
  reason?: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  PENDING: "بانتظار المراجعة",
  APPROVED: "معتمد",
  REJECTED: "مرفوض",
};

export async function previewCreateLeave(input: PreviewCreateLeaveInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const created = await createLeaveRequest({ ...input, client: tx as never });

    const employee = await (
      tx as unknown as {
        employee: {
          findUnique: (args: unknown) => Promise<{
            fullName?: string | null;
            fullNameAr?: string | null;
            code?: string | null;
            annualLeaveBalance?: unknown;
            sickLeaveBalance?: unknown;
            emergencyLeaveBalance?: unknown;
          } | null>;
        };
      }
    ).employee.findUnique({
      where: { id: created.employeeId },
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
    const category = LEAVE_BALANCE_BY_CATEGORY[created.category] ?? LEAVE_BALANCE_BY_CATEGORY.ANNUAL;
    const days = Number(created.daysCount);
    const before = employee ? Number((employee as Record<string, unknown>)[category.field] ?? 0) : 0;
    // The same rule the approval uses decides whether the days are covered, so the
    // window cannot say «كافي» while the approval refuses.
    const enough = hasSufficientBalance(
      { opening: before, used: 0, pending: 0, adjustment: 0 },
      days,
    );
    const after = Math.round((before - days) * 100) / 100;

    return {
      kind: "طلب إجازة جديد",
      reference: employee?.code ?? undefined,
      party: { label: "الموظف", name },
      amounts: [
        { label: "عدد الأيام", value: days, format: "count", emphasis: true },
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
          after: `${formatEgyptDateDDMMYYYY(created.startDate)} — ${formatEgyptDateDDMMYYYY(created.endDate)}`,
        },
        {
          label: "حالة الطلب",
          before: "—",
          after: STATUS_LABEL[created.status] ?? created.status,
        },
      ],
      warnings:
        enough.sufficient
          ? []
          : [`الرصيد مش كافي: ناقص ${enough.shortage} يوم، والاعتماد هيترفض لحد ما الرصيد يتظبط.`],
    };
  });
}
