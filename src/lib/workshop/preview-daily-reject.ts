import { previewInRollback } from "@/lib/preview";
import { rejectWorkshopMovement } from "@/lib/workshop/daily-reject-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What rejecting a pending movement will do, before it does it.
 *
 * A rejection books nothing: the row stays with its reason and the day's cashbox
 * stops counting it. The window says that out loud, so nobody expects an entry
 * that never comes.
 */
export async function previewDailyReject(options: {
  id: string;
  rejectReason: string;
  actor: { id: string };
}): Promise<ImpactPreview> {
  const { id, rejectReason, actor } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await rejectWorkshopMovement({ id, rejectReason, actor, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    return {
      kind: "رفض حركة ورشة",
      reference: result.reason,
      party: result.categoryName ? { label: "التصنيف", name: result.categoryName } : null,
      amounts: [{ label: "المبلغ المرفوض", value: money(result.amount), format: "money", emphasis: true }],
      effects: [
        { label: "الحركة", before: "منتظرة التأكيد", after: "مرفوضة", note: "السطر بيفضل في اليوم بسببه" },
        {
          label: "الدفاتر",
          before: "مفيش قيد",
          after: "مفيش قيد",
          note: "الرفض مش بيسجل قيد ولا مصروف — الحركة ما وصلتش للدفاتر أصلاً",
        },
        {
          label: "خزنة الورشة",
          before: "—",
          after: "مش بتتأثر",
          note: "الحركة المرفوضة مش بتتحسب في رصيد اليوم",
        },
        {
          label: "سبب الرفض",
          before: "—",
          after: result.rejectReason,
          note: "بيتسجل مع الحركة، فاليوزر يعرف ليه اترفضت",
        },
      ],
      journal: null,
      warnings: [
        "الرفض مش إلغاء: الحركة المنتظرة ما اتسجلتش أصلاً، فمفيش قيد يتعكس. لو الحركة اتأكدت قبل كده، استخدم «الغي» بدل الرفض.",
      ],
    };
  });
}
