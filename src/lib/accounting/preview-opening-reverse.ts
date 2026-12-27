import { previewInRollback } from "@/lib/preview";
import { reverseOpeningBalances } from "@/lib/accounting/opening-reverse-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What reversing the opening balances will do, before it does it.
 *
 * The mirror entry cancels the original, and every customer card, supplier
 * ledger, treasury opening figure and shelf this posting created goes back. The
 * window runs the same reversal inside a transaction it throws away and reads the
 * stored lines back, so the counts and the entry are the save's own.
 */
export async function previewOpeningReverse(options: { companyId: string }): Promise<ImpactPreview> {
  const { companyId } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await reverseOpeningBalances({ companyId, client: tx as never });
    const reversal = await tx.journalEntry.findUnique({
      where: { id: result.reversalEntryId },
      include: { items: { include: { account: { select: { name: true } } } } },
    });
    const lines = (reversal?.items ?? []).map((item) => ({
      account: item.account?.name ?? "",
      debit: Math.round(Number(item.debit ?? 0) * 100) / 100,
      credit: Math.round(Number(item.credit ?? 0) * 100) / 100,
    }));

    return {
      kind: "عكس الأرصدة الافتتاحية",
      reference: result.reversedEntryNumber,
      party: null,
      amounts: [{ label: "قيود العكس", value: lines.length, format: "count" }],
      effects: [
        { label: "القيد الأصلي", before: result.reversedEntryNumber, after: "معكوس بقيد مقابل" },
        { label: "عملاء", before: result.customers, after: 0, format: "count", note: "أرصدتهم بترجع زي ما كانت" },
        { label: "موردون", before: result.suppliers, after: 0, format: "count", note: "أرصدتهم بترجع زي ما كانت" },
        { label: "خزائن", before: result.treasuries, after: 0, format: "count", note: "الرصيد الافتتاحي بيرجع صفر" },
        {
          label: "أصناف المخزون",
          before: result.stockRows,
          after: 0,
          format: "count",
          note: "الصفوف اللي القيد عملها على الأرفف بتتشال",
        },
        {
          label: "الخزينة الحالية",
          before: "—",
          after: "بتقل بقيمة الرصيد الافتتاحي",
          note: "لو الخزينة اتحركت بعد كده، راجع رصيدها بعده",
        },
      ],
      journal: { label: `قيد العكس ${reversal?.entryNumber ?? ""}`, lines, total: lines.reduce((sum, line) => sum + line.debit, 0) },
      warnings: [
        "العكس مش بيمسح القيد الأصلي — بيسجل قيد مقابل، والاتنين بيفضلوا في الدفاتر.",
      ],
    };
  });
}
