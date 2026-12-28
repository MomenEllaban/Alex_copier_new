import { previewInRollback } from "@/lib/preview";
import { reviewLeave, type ReviewLeaveInput } from "@/lib/hr/review-leave";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What approving or rejecting a leave request will do, before it does it.
 *
 * Approving takes days off the balance the employee's leave is worth: the window
 * shows the employee, the type, the days, the dates, and the balance before and
 * after, from the save's own run. A request the balance cannot cover is refused
 * here with the same sentence the save would give.
 */
export async function previewReviewLeave(input: ReviewLeaveInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await reviewLeave({ ...input, client: tx as never });
    const approved = input.action === "approve";
    const days = (value: number | null) => (value === null ? "—" : String(value));

    return {
      kind: approved ? "اعتماد إجازة" : "رفض إجازة",
      reference: result.employeeCode ?? undefined,
      party: { label: "الموظف", name: result.employeeName },
      amounts: [
        { label: "عدد الأيام", value: result.days, format: "count", emphasis: true },
        { label: "الرصيد بعد الاعتماد", value: result.balanceAfter ?? 0, format: "count" },
      ],
      effects: [
        {
          label: `رصيد الإجازات ${result.categoryLabel ?? "بدون رصيد"}`,
          before: days(result.balanceBefore),
          after: days(result.balanceAfter),
          format: "count",
          note: approved
            ? "الأيام بتتخصم من الرصيد في نفس الحفظ"
            : "الرفض ما بيلمسش الرصيد — الأيام بتفضل زي ما هي",
        },
        {
          label: "الفترة",
          before: "—",
          after: `${formatEgyptDateDDMMYYYY(new Date(result.startDate))} — ${formatEgyptDateDDMMYYYY(new Date(result.endDate))}`,
        },
        {
          label: "حالة الطلب",
          before: "بانتظار المراجعة",
          after: approved ? "معتمد" : "مرفوض",
          note: "الحالة بتتسجل مع اسم اللي راجعه في سجل الموافقات",
        },
      ],
      warnings:
        approved && result.balanceAfter !== null && result.balanceAfter < 0
          ? ["الرصيد هيبقى أقل من صفر بعد الاعتماد — راجع الطلب قبل ما تعتمده."]
          : [],
    };
  });
}
