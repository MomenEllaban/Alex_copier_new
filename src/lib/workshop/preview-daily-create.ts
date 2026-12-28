import { previewInRollback } from "@/lib/preview";
import { createWorkshopMovement } from "@/lib/workshop/daily-create-service";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a workshop movement will do, before it is saved.
 *
 * The movement starts pending: no entry, no expense, and the day's cashbox only
 * counts it after someone confirms it. The window runs the same save inside a
 * transaction it throws away, so the day it lands in and whether that day has to
 * be reopened are the save's own answers.
 */
export async function previewDailyCreate(input: {
  companyId: string;
  actorId: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  revenueType: string | null;
  customerId: string | null;
  categoryId: string | null;
  targetDate: Date;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await createWorkshopMovement({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;
    const isIn = result.direction === "IN";

    const effects = [
      {
        label: "اليوم",
        before: "—",
        after: formatEgyptDateDDMMYYYY(new Date(result.bookDate)),
        note: result.reopened ? "اليوم كان مقفول، فهيتفتح تاني عشان الحركة تتحسب فيه" : "الحركة بتتسجل في يومها",
      },
      {
        label: isIn ? "الوارد" : "الصادر",
        before: 0,
        after: money(result.amount),
        format: "money" as const,
        note: "بيتحسب في إجمالي اليوم بعد التأكيد بس",
      },
      {
        label: "حالة الحركة",
        before: "—",
        after: "منتظرة التأكيد",
        note: "مفيش قيد ومفيش مصروف لحد ما المحاسب يأكدها",
      },
      {
        label: "خزنة الورشة",
        before: "—",
        after: "لسه ما اتأثرتش",
        note: "الفلوس بتتحرك في خزنة الورشة وقت التأكيد",
      },
    ];
    if (result.reopened) {
      effects.push({
        label: "اليوم المقفول",
        before: "مقفول",
        after: "مفتوح",
        note: "لازم يتقفل تاني بعد الحركة، ووقتها التسليم بيتحسب من جديد",
      });
    }

    return {
      kind: isIn ? "إضافة وارد ورشة" : "إضافة صادر ورشة",
      reference: result.reason,
      party: result.categoryName
        ? { label: "التصنيف", name: result.categoryName }
        : result.customerName
          ? { label: "العميل", name: result.customerName }
          : null,
      amounts: [{ label: isIn ? "الوارد" : "الصادر", value: money(result.amount), format: "money", emphasis: true }],
      effects,
      journal: null,
      warnings: [
        isIn
          ? "الوارد ده مش إيراد لحد ما يتأكد — بعد التأكيد بيتسجل إيراد ورشة على 4101."
          : "الصادر ده مش مصروف لحد ما يتأكد — بعد التأكيد بيتسجل مصروف ورشة على 5102.",
      ],
    };
  });
}
