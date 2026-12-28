import { previewInRollback } from "@/lib/preview";
import { editWorkshopMovement } from "@/lib/workshop/daily-edit-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing a pending movement will change, before it changes.
 *
 * The movement is still pending, so no entry moves: what changes is what the
 * confirmation will later book. The window runs the same edit inside a
 * transaction it throws away and shows the old and new figures side by side.
 */
export async function previewDailyEdit(input: {
  id: string;
  before: {
    direction: string;
    amount: number;
    reason: string;
    categoryName: string | null;
  };
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  revenueType: string | null;
  customerId: string | null;
  categoryId: string | null;
}): Promise<ImpactPreview> {
  const { before, ...rest } = input;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await editWorkshopMovement({ ...rest, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;
    const wasIn = before.direction === "IN";
    const isIn = result.direction === "IN";

    return {
      kind: "تعديل حركة ورشة",
      reference: result.reason,
      party: result.categoryName ? { label: "التصنيف", name: result.categoryName } : null,
      amounts: [
        { label: "قبل", value: money(before.amount), format: "money" },
        { label: "بعد", value: money(result.amount), format: "money", emphasis: true },
      ],
      effects: [
        { label: "المبلغ", before: money(before.amount), after: money(result.amount), format: "money" },
        {
          label: "النوع",
          before: wasIn ? "وارد" : "صادر",
          after: isIn ? "وارد" : "صادر",
          note: wasIn === isIn ? "النوع زي ما هو" : "النوع اتغير — القيد بيتسجل بالنوع الجديد وقت التأكيد",
        },
        {
          label: "التصنيف",
          before: before.categoryName ?? "بدون تصنيف",
          after: result.categoryName ?? "بدون تصنيف",
        },
        { label: "البيان", before: before.reason, after: result.reason },
        {
          label: "الدفاتر",
          before: "مفيش قيد",
          after: "مفيش قيد",
          note: "الحركة لسه منتظرة، فالتعديل مش بيعمل قيد — القيد بيتسجل وقت التأكيد",
        },
      ],
      journal: null,
      warnings: ["التعديل على حركة منتظرة بس. الحركة المؤكدة مينفعش تتعدل — بيتعمل لها إلغاء وقيد جديد."],
    };
  });
}
