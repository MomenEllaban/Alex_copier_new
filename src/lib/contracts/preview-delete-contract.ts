import { previewInRollback } from "@/lib/preview";
import { deleteContract } from "@/lib/contracts/delete-contract";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What deleting a contract will do, before it does it.
 *
 * This is a money action: the receipts collected against the contract are reversed
 * and the rent it recognised is closed out, so the accountant sees how many
 * receipts, how much money, and which entry, before he agrees. The receipts and
 * visits stay in the records; only the contract row goes.
 */
export async function previewDeleteContract(input: {
  id: string;
  companyId: string;
  actorId: string;
  reason: string;
  contractNumber: string;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await deleteContract({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const effects: ImpactLine[] = [
      { label: "العقد", before: result.contractNumber, after: "بيتشال من القايمة", note: "السجل نفسه بيتشال، مش بيتأرشف" },
      {
        label: "سندات التحصيل",
        before: result.receiptsReversed,
        after: 0,
        format: "count",
        note:
          result.receiptsReversed > 0
            ? "بتتعكس بسند عكسي بالسبب اللي كتبته، والفلوس بترجع للخزينة"
            : "مفيش سندات تحصيل على العقد",
      },
      {
        label: "الفلوس اللي هترجع",
        before: money(result.receiptsTotal),
        after: 0,
        format: "money",
        note: "مجموع سندات التحصيل اللي هتتعكس",
      },
      {
        label: "قيد الإيجار المستحق",
        before: result.receivableClosed ? "مسجل" : "مفيش",
        after: result.receivableClosed ? "مقفول بقيد عكسي" : "—",
        note: "القيد ما بيموتش مع السجل — بيتقفل بعكس بسبب مكتوب",
      },
      {
        label: "الزيارات",
        before: result.visitsDetached,
        after: result.visitsDetached,
        format: "count",
        note: "الزيارات بتفضل في السجلات، بس بتتفصل عن العقد",
      },
    ];

    return {
      kind: "حذف عقد",
      reference: result.contractNumber,
      party: null,
      amounts: [{ label: "فلوس هترجع", value: money(result.receiptsTotal), format: "money", emphasis: true }],
      effects,
      journal: null,
      warnings: [
        result.receiptsReversed > 0
          ? "الحذف بيعكس سندات التحصيل — راجع مبلغ الفلوس اللي هيرجع قبل ما تضغط."
          : "مفيش فلوس اتقبضت على العقد، فالحذف مش بيرجع مبالغ.",
      ],
    };
  });
}
