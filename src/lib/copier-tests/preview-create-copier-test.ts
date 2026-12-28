import { previewInRollback } from "@/lib/preview";
import { createCopierTest } from "@/lib/copier-tests/create-copier-test";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What recording a machine test will do, before it is saved.
 *
 * The test moves the machine's meter, and a collected amount becomes a settlement
 * waiting for the accountant — money the system does not count as revenue until it
 * is verified. The image is not uploaded by a preview; the window says the photo is
 * attached on save.
 */
export async function previewCreateCopierTest(input: {
  customerId: string;
  customerName: string;
  engineerId: string;
  machineId: string | null;
  pageCount: number;
  blackCounter: number | null;
  colorCounter: number | null;
  repairStatement: string | null;
  spareParts: string | null;
  collectedAmount: number | null;
  collectionNote: string | null;
  notes: string | null;
  testDate: Date | null;
  actorId: string;
  hasImage: boolean;
}): Promise<ImpactPreview> {
  const { hasImage, ...rest } = input;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await createCopierTest({
      ...rest,
      imageUrl: null,
      imagePublicId: null,
      client: tx as never,
    });
    const money = (value: number) => Math.round(value * 100) / 100;

    const effects: ImpactLine[] = [
      {
        label: "العدادات",
        before: "—",
        after: `أسود ${result.blackCounter ?? "—"} · ألوان ${result.colorCounter ?? "—"} · ورق ${result.pageCount}`,
        note: result.machineLabel
          ? "عداد الماكينة بيتظبط على القراءة دي، فكارت الماكينة والاختبار يفضلوا متطابقين"
          : "الاختبار من غير ماكينة، فالعداد مش بيتأثر",
      },
    ];
    if (result.collectedAmount != null) {
      effects.push({
        label: "تحصيل",
        before: 0,
        after: money(result.collectedAmount),
        format: "money",
        note: `بيتسجل تسوية ${result.settlementNumber ?? ""} في انتظار اعتماد المحاسب — مش إيراد على طول`,
      });
    }
    if (hasImage) {
      effects.push({
        label: "الصورة",
        before: "—",
        after: "بتترفع مع الحفظ",
        note: "الصورة مش بتترفع في المعاينة — بترفع لما تحفظ فعلاً",
      });
    }

    return {
      kind: "اختبار ماكينة جديد",
      reference: result.machineLabel ?? "بدون ماكينة",
      party: { label: "العميل", name: input.customerName },
      amounts: [
        { label: "المحصل", value: money(result.collectedAmount ?? 0), format: "money", emphasis: true },
      ],
      effects,
      journal: null,
      warnings: [
        result.collectedAmount != null
          ? "المبلغ المحصل بيتسجل تسوية في انتظار اعتماد المحاسب — الفلوس مش بتتحسب إيراد قبل الاعتماد."
          : "الاختبار مش بيسجل فلوس، لأنه من غير تحصيل.",
      ],
    };
  });
}
