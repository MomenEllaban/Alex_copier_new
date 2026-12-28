import { previewInRollback } from "@/lib/preview";
import { reverseWorkshopMovement } from "@/lib/workshop/daily-reverse-service";
import { WORKSHOP_JE_REVERSAL } from "@/lib/workshop-ledger";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What cancelling a confirmed workshop movement will do, before it does it.
 *
 * Nothing is deleted: a second row of the opposite direction cancels the first,
 * the expense the confirmation created goes, and the entry is reversed rather
 * than re-posted. The window runs the same cancellation inside a transaction it
 * throws away.
 */
export async function previewDailyReverse(options: {
  id: string;
  reason: string;
  actor: { id: string; name?: string | null };
}): Promise<ImpactPreview> {
  const { id, reason, actor } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await reverseWorkshopMovement({ id, reason, actor, client: tx as never });

    const entry = await tx.journalEntry.findFirst({
      where: { referenceType: WORKSHOP_JE_REVERSAL, referenceId: result.reversedTransactionId },
      orderBy: { createdAt: "desc" },
      include: { items: { include: { account: { select: { code: true, name: true } } } } },
    });
    const lines = (entry?.items ?? []).map((item) => ({
      account: `${item.account?.code ?? ""} ${item.account?.name ?? ""}`.trim(),
      debit: Math.round(Number(item.debit ?? 0) * 100) / 100,
      credit: Math.round(Number(item.credit ?? 0) * 100) / 100,
    }));
    const money = (value: number) => Math.round(value * 100) / 100;
    const wasIn = result.originalDirection === "IN";

    return {
      kind: "عكس حركة ورشة",
      reference: result.originalReason,
      party: result.categoryName ? { label: "التصنيف", name: result.categoryName } : null,
      amounts: [{ label: "المبلغ المعكوس", value: money(result.amount), format: "money", emphasis: true }],
      effects: [
        {
          label: "الحركة الأصلية",
          before: wasIn ? "وارد مؤكد" : "صادر مؤكد",
          after: wasIn ? "وارد ملغي" : "صادر ملغي",
          note: "الحركة الأصلية بتفضل في اليوم بقيمتها — مش بتتمسح",
        },
        {
          label: "سطر العكس",
          before: "—",
          after: `${wasIn ? "صادر" : "وارد"} ${money(result.amount)}`,
          format: "money" as const,
          note: "بيتسجل سطر جديد بالعكس، وسبب الإلغاء بيتكتب معاه",
        },
        ...(result.deletedExpense
          ? [
              {
                label: "المصروف اللي اتسجل",
                before: money(result.amount),
                after: 0,
                format: "money" as const,
                note: "سطر المصروف بيتشال من شاشة المصروفات لأن الحركة اتلغت",
              },
            ]
          : []),
        {
          label: "إجمالي اليوم",
          before: wasIn ? `وارد ${money(result.amount)}` : `صادر ${money(result.amount)}`,
          after: "صافي صفر للحركة دي",
          note: "الوارد والصادر بيتجمعوا مع بعض، فالحركة الملغية مش بتأثر على النتيجة",
        },
      ],
      journal: entry
        ? { label: `قيد العكس ${entry.entryNumber}`, lines, total: lines.reduce((sum, line) => sum + line.debit, 0) }
        : null,
      warnings: [
        "الإلغاء بيسجل حركة عكس — الأصل والبديل بيفضلوا في اليوم، ومينفعش تلغي الحركة مرتين.",
      ],
    };
  });
}
