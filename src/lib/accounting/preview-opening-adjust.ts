import { previewInRollback } from "@/lib/preview";
import { adjustOpeningBalance, type AdjustKind } from "@/lib/accounting/opening-adjust-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What correcting one opening line will do, before it does it.
 *
 * A correction posts a small entry for the difference only, so the window has to
 * show three things the accountant cannot work out from the screen: what the
 * line was posted with, what earlier corrections did to it, and the entry this
 * correction writes. It runs the save's own function inside a transaction it
 * throws away, so the difference and the entry are the ones the save writes.
 */
export async function previewOpeningAdjust(options: {
  companyId: string;
  kind: AdjustKind;
  refId: string;
  newAmount: number;
  expectedCurrent: number | null;
}): Promise<ImpactPreview> {
  const { companyId, kind, refId, newAmount, expectedCurrent } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await adjustOpeningBalance({
      companyId,
      kind,
      refId,
      newAmount,
      expectedCurrent,
      date: new Date(),
      clientRequestId: null,
      client: tx as never,
    });

    const entry = await tx.journalEntry.findUnique({
      where: { id: result.entryId },
      include: { items: { include: { account: { select: { name: true } } } } },
    });
    const lines = (entry?.items ?? []).map((item) => ({
      account: item.account?.name ?? "",
      debit: Math.round(Number(item.debit ?? 0) * 100) / 100,
      credit: Math.round(Number(item.credit ?? 0) * 100) / 100,
    }));

    const kindWord =
      kind === "CUSTOMER" ? "عميل" : kind === "SUPPLIER" ? "مورد" : "خزينة";
    const grew = result.delta > 0;

    return {
      kind: `تصحيح رصيد افتتاحي — ${kindWord}`,
      reference: result.entryNumber,
      party: { label: kindWord, name: result.name },
      amounts: [
        { label: "الرصيد المسجّل", value: result.current, format: "money" },
        { label: "الرصيد الصحيح", value: newAmount, format: "money" },
        { label: "الفرق", value: result.delta, format: "money" },
      ],
      effects: [
        {
          label: kindWord,
          before: result.current,
          after: newAmount,
          format: "money",
          note: grew ? "الرصيد هيزيد بالفرق" : "الرصيد هيقل بالفرق",
        },
        {
          label: "الرصيد الأصلي في القيد",
          before: result.original,
          after: result.original,
          format: "money",
          note: "القيد الأصلي مش بيتعدّل — التصحيح بيتسجل في قيد لوحده",
        },
        {
          label: "تصحيحات سابقة",
          before: result.adjusted,
          after: Math.round((result.adjusted + result.delta) * 100) / 100,
          format: "money",
        },
        {
          label: "حساب «3900 أرصدة افتتاحية»",
          before: "—",
          after: grew ? "مدين بالفرق" : "دائن بالفرق",
          note: "الفرق بيتقفل على حساب الأرصدة الافتتاحية، فالقيد بيفضل متوازن",
        },
      ],
      journal: {
        label: `قيد التصحيح ${result.entryNumber}`,
        lines,
        total: lines.reduce((sum, line) => sum + line.debit, 0),
      },
      warnings: [
        "التصحيح بيسجّل قيد جديد في اليومية، والقيد الأصلي بيفضل زي ما هو — مش بيتعدّل ولا بيتشال.",
        "الفرق بيتحسب من الرصيد وقت الحفظ، مش من الرقم اللي على الشاشة.",
      ],
    };
  });
}
