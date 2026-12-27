import { previewInRollback } from "@/lib/preview";
import { postOpeningStock } from "@/lib/accounting/opening-stock-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What posting the value of unposted opening stock will do, before it does it.
 *
 * One entry per product: Dr inventory / Cr 3900, at the product's own purchase
 * price times the units its opening movements brought in. The window runs the
 * same function inside a transaction it throws away, so the products and the
 * values shown are the ones the save writes.
 */
const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

export async function previewOpeningStock(options: { companyId: string; productIds?: unknown }): Promise<ImpactPreview> {
  const { companyId, productIds } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const posted = await postOpeningStock({ companyId, productIds, client: tx as never });
    const total = money(posted.reduce((sum, row) => sum + row.value, 0));

    return {
      kind: "ترحيل قيمة المخزون الافتتاحي",
      reference: null,
      party: null,
      amounts: [
        { label: "قيمة المخزون هتترحّل", value: total, emphasis: true },
        { label: "عدد الأصناف", value: posted.length, format: "count" },
      ],
      effects: [
        {
          label: "قيود جديدة",
          before: "لا يوجد",
          after: posted.length,
          format: "count",
          note: "قيد لكل صنف: مدين مخزون / دائن 3900 أرصدة افتتاحية",
        },
        ...posted.slice(0, 8).map((row) => ({
          label: row.productName,
          before: null,
          after: row.value,
          note: `${row.quantity} وحدة × ${row.unitCost}`,
        })),
        ...(posted.length > 8
          ? [{ label: "وأصناف تانية", before: null, after: null, note: `${posted.length - 8} صنف — بالقيم اللي فوق في الإجمالي` }]
          : []),
        {
          label: "الخزينة",
          before: "بدون تغيير",
          after: "بدون تغيير",
          note: "القيمة دي على الرف مش نقدية",
        },
      ],
      journal: null,
      warnings:
        posted.length === 0
          ? ["مفيش مخزون افتتاحي غير مرحّل — كل القيمة اللي على الرف موجودة في الدفاتر."]
          : [],
    };
  });
}
