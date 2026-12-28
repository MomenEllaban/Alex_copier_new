import { previewInRollback } from "@/lib/preview";
import { getInventorySettings } from "@/lib/services/inventory/inventory-settings-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What changing the stock policy will do, before it is saved.
 *
 * The two switches decide whether a sale can go through with nothing on the
 * shelf: one refuses, the other only warns. Turning the refusal off is the moment
 * stock can read below zero, so the window counts what is already at zero or below
 * today — the rows a single movement would push negative — and says it in words a
 * storekeeper reads without asking.
 */
export async function previewInventorySettings(input: {
  companyId: string;
  allowNegativeStock: boolean;
  warnOnNegativeStock: boolean;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const current = await getInventorySettings(input.companyId);
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;

    const [atZero, belowZero, warehouses] = await Promise.all([
      db.warehouseInventory.count({ where: { quantity: 0, warehouse: { companyId: input.companyId } } }),
      db.warehouseInventory.count({ where: { quantity: { lt: 0 }, warehouse: { companyId: input.companyId } } }),
      db.warehouse.count({ where: { companyId: input.companyId } }),
    ]);

    const turningOn = !current.allowNegativeStock && input.allowNegativeStock;

    return {
      kind: "سياسة المخزون",
      reference: null,
      amounts: [
        { label: "أصناف رصيدها صفر دلوقتي", value: atZero, format: "count", emphasis: true },
        { label: "أصناف رصيدها أقل من صفر", value: belowZero, format: "count" },
      ],
      effects: [
        {
          label: "الصرف من غير رصيد",
          before: current.allowNegativeStock ? "مسموح" : "مرفوض",
          after: input.allowNegativeStock ? "مسموح" : "مرفوض",
          note: turningOn
            ? "بعد الحفظ، صرف أكتر من المتاح هيتسجل برصيد سالب بدل ما يترفض"
            : "الرصيد مش هينزل تحت الصفر — الصرف الزيادة بيترفض",
        },
        {
          label: "التحذير عند الرصيد السالب",
          before: current.warnOnNegativeStock ? "بيحذّر" : "من غير تحذير",
          after: input.warnOnNegativeStock ? "بيحذّر" : "من غير تحذير",
          note: "التحذير بيسأل قبل ما يسمح، والمنع بيرفض من غير سؤال",
        },
        { label: "المخازن اللي عليها السياسة", before: "—", after: warehouses, format: "count" },
      ],
      warnings: turningOn
        ? [
            `بعد الحفظ أي صنف ممكن يبقى رصيده سالب (${atZero + belowZero} صنف رصيده صفر أو أقل دلوقتي)، والكميات السالبة دي بتظهر في الجرد والتقارير لحد ما تتسوى.`,
          ]
        : [],
    };
  });
}
