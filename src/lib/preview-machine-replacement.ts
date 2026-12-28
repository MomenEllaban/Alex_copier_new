import { previewInRollback } from "@/lib/preview";
import { replaceMachine, type ReplaceMachineInput } from "@/lib/machine-replacement";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What replacing a machine will do, before it does it.
 *
 * A replacement takes a machine off a customer, re-points his contracts at
 * another one, creates the returned machine as stock in a company's warehouse and
 * moves that stock in. The dialog said only "replace"; now the window runs the
 * same swap inside a transaction it throws away and shows the contract numbers
 * that move, the machine that leaves, the one that arrives, and the value the
 * returned machine is taken in at.
 */
export async function previewReplaceMachine(input: ReplaceMachineInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await replaceMachine({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    return {
      kind: "استبدال ماكينة",
      reference: result.serialNumber,
      party: null,
      amounts: [
        {
          label: "قيمة الاستبدال",
          value: money(Number(input.tradeInValue) || 0),
          format: "money",
          emphasis: true,
        },
        { label: "الكمية اللي هتدخل المخزن", value: result.stockQuantity, format: "count" },
      ],
      effects: [
        {
          label: "الماكينة الخارجة من عند العميل",
          before: result.serialNumber,
          after: "بقت في مخزن الشركة",
          note: "بترجع كمنتج استبدال وبتتسجل في مخزن الشركة المستلمة",
        },
        {
          label: "الماكينة الجديدة",
          before: "—",
          after: result.newMachineId ? "هتتركب عند العميل" : "مفيش بديل — العقد هيفضل بدون ماكينة",
          note: result.newMachineId ? "العقد هيتحول على الماكينة الجديدة" : "اخترت إن العقد يتفك من غير بديل",
        },
        {
          label: "العقود اللي هتتغير",
          before: "—",
          after: result.migratedContractIds.length,
          format: "count",
          note:
            result.migratedContractIds.length > 0
              ? "العقود دي هتتحول على الماكينة الجديدة في نفس الحركة"
              : "الماكينة مش مرتبطة بعقد، فمفيش عقد هيتغير",
        },
        {
          label: "المخزن المستلم",
          before: "—",
          after: result.warehouseName,
          note: `المنتج: ${result.productName}`,
        },
      ],
      warnings: [
        "الاستبدال بيتسجل مرة واحدة وبيفضل في سجل التغييرات — مش بيتمسح.",
      ],
    };
  });
}
