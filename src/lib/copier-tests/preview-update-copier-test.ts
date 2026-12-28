import { previewInRollback } from "@/lib/preview";
import { updateCopierTest } from "@/lib/copier-tests/update-copier-test";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing a machine test will do, before it is saved.
 *
 * The counters on the test are the machine's own meter: editing them moves the
 * machine card too. The window runs the same save inside a transaction it throws
 * away and shows the counters, the machine and the money collected.
 */
export async function previewUpdateCopierTest(input: {
  id: string;
  updateData: Record<string, unknown>;
  machineId: string | null;
  before: {
    blackCounter: number | null;
    colorCounter: number | null;
    pageCount: number;
    collectedAmount: number | null;
    machineLabel: string | null;
  };
}): Promise<ImpactPreview> {
  const { before, ...rest } = input;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await updateCopierTest({ ...rest, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const effects: ImpactLine[] = [
      {
        label: "عداد الأسود",
        before: before.blackCounter ?? "—",
        after: result.blackCounter ?? "—",
        format: "count",
      },
      {
        label: "عداد الألوان",
        before: before.colorCounter ?? "—",
        after: result.colorCounter ?? "—",
        format: "count",
      },
      {
        label: "عدد الأوراق",
        before: before.pageCount,
        after: result.pageCount,
        format: "count",
      },
      {
        label: "المبلغ المحصل",
        before: before.collectedAmount ?? 0,
        after: result.collectedAmount ?? 0,
        format: "money",
        note: "تعديل المبلغ هنا مش بيعمل تسوية جديدة — التسوية بتتعمل وقت تسجيل الاختبار",
      },
    ];
    if (result.machineLabel) {
      effects.push({
        label: "عداد الماكينة",
        before: before.machineLabel ?? result.machineLabel,
        after: result.machineLabel,
        note: result.meterSynced
          ? "عداد الماكينة بيتظبط على قراءة الاختبار، فالكارت والاختبار يفضلوا متطابقين"
          : "مفيش ماكينة مربوطة، فالعداد مش بيتأثر",
      });
    }

    return {
      kind: "تعديل اختبار ماكينة",
      reference: result.machineLabel ?? "بدون ماكينة",
      party: result.machineLabel ? { label: "الماكينة", name: result.machineLabel } : null,
      amounts: [{ label: "المحصل", value: money(result.collectedAmount ?? 0), format: "money", emphasis: true }],
      effects,
      journal: null,
      warnings: ["تعديل الاختبار مش بيسجل فلوس في الدفاتر — التحصيل بيتسجل بتسوية لما المحاسب يعتمدها."],
    };
  });
}
