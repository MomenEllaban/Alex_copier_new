import { previewInRollback } from "@/lib/preview";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a store will do, before it is saved.
 *
 * A store is where stock lives, and marking it «main» moves that flag off the one
 * that carries it now: the main store is where an opening quantity lands and where
 * a sale takes its stock from. The window runs the same two writes inside a
 * transaction it throws away and names the store that loses the flag.
 */
export async function previewCreateWarehouse(input: {
  name: string;
  companyId: string;
  isMain: boolean;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;
    const [company, currentMain, stores] = await Promise.all([
      db.company.findUnique({ where: { id: input.companyId }, select: { name: true, nameAr: true } }),
      db.warehouse.findFirst({
        where: { companyId: input.companyId, isMain: true },
        select: { name: true },
      }),
      db.warehouse.count({ where: { companyId: input.companyId } }),
    ]);

    return {
      kind: "مستودع جديد",
      reference: input.name,
      party: null,
      amounts: [
        { label: "المستودعات في الشركة بعد الحفظ", value: stores + 1, format: "count", emphasis: true },
        { label: "المستودعات دلوقتي", value: stores, format: "count" },
      ],
      effects: [
        {
          label: "المستودع",
          before: "—",
          after: `${input.name} — ${company?.nameAr || company?.name || ""}`.trim(),
          note: "بيتضاف من غير أي كمية — الرصيد بيتسجل من الأرصدة الافتتاحية أو فاتورة شراء",
        },
        {
          label: "المستودع الرئيسي",
          before: currentMain?.name ?? "مفيش مستودع رئيسي",
          after: input.isMain ? input.name : (currentMain?.name ?? "مفيش مستودع رئيسي"),
          note: input.isMain
            ? "العلامة هتتنقل للمستودع الجديد، والكميات الافتتاحية بعد كده بتروح له"
            : "العلامة زي ما هي — المستودع الجديد مش رئيسي",
        },
      ],
      warnings: input.isMain && currentMain
        ? [`«${currentMain.name}» هيفقد علامة المستودع الرئيسي. الكميات الافتتاحية بعد كده هتتسجل على «${input.name}».`]
        : [],
    };
  });
}
