import { previewInRollback } from "@/lib/preview";
import { confirmWorkshopMovement } from "@/lib/workshop/daily-confirm-service";
import { WORKSHOP_CASH_CODE, WORKSHOP_EXPENSE_CODE, WORKSHOP_JE_REF, WORKSHOP_REVENUE_CODE } from "@/lib/workshop-ledger";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What confirming a workshop movement will book, before it books it.
 *
 * A pending movement has no entry: nothing is in the books until someone
 * confirms it. The window runs the confirmation inside a transaction it throws
 * away, so the entry, the expense row and the cashbox figure it shows are the
 * ones the save writes.
 */
export async function previewDailyConfirm(options: {
  id: string;
  actor: { id: string; name?: string | null };
}): Promise<ImpactPreview> {
  const { id, actor } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await confirmWorkshopMovement({ id, actor, client: tx as never });

    const entry = await tx.journalEntry.findFirst({
      where: { referenceType: WORKSHOP_JE_REF, referenceId: result.id },
      orderBy: { createdAt: "desc" },
      include: { items: { include: { account: { select: { code: true, name: true } } } } },
    });
    const lines = (entry?.items ?? []).map((item) => ({
      account: `${item.account?.code ?? ""} ${item.account?.name ?? ""}`.trim(),
      debit: Math.round(Number(item.debit ?? 0) * 100) / 100,
      credit: Math.round(Number(item.credit ?? 0) * 100) / 100,
    }));

    const expense = result.expenseId
      ? await tx.expense.findUnique({ where: { id: result.expenseId }, select: { amount: true, category: true } })
      : null;

    const money = (value: number) => Math.round(value * 100) / 100;
    const isIn = result.direction === "IN";

    const effects = [
      {
        label: isIn ? "إيراد الورشة" : "مصروف الورشة",
        before: 0,
        after: money(result.amount),
        format: "money" as const,
        note: isIn
          ? `بيتحط على ${WORKSHOP_REVENUE_CODE} — وارد الورشة، والقيد بيتسجل وقت التأكيد`
          : `بيتحط على ${WORKSHOP_EXPENSE_CODE} — مصروف الورشة، والقيد بيتسجل وقت التأكيد`,
      },
      {
        label: `خزنة الورشة (${WORKSHOP_CASH_CODE})`,
        before: "—",
        after: isIn ? `بتزيد ${money(result.amount)}` : `بتقل ${money(result.amount)}`,
        note: "الفلوس بتتحرك في خزنة الورشة، مش في خزينة الشركة",
      },
      {
        label: "حالة الحركة",
        before: "منتظرة التأكيد",
        after: "مؤكدة",
        note: "بعد التأكيد مينفعش تتأكد تاني ولا تتعدل — بيتعمل قيد عكسي لو فيه غلط",
      },
    ];
    if (expense) {
      effects.push({
        label: "مصروف في شاشة المصروفات",
        before: "—",
        after: `${expense.category ?? ""} · ${money(Number(expense.amount ?? 0))}`,
        note: "سطر جديد بيتسجل باسم الورشة، وتقدر تشوفه من شاشة المصروفات",
      });
    }

    return {
      kind: isIn ? "تأكيد وارد ورشة" : "تأكيد صادر ورشة",
      reference: result.reason,
      party: result.categoryName ? { label: "التصنيف", name: result.categoryName } : null,
      amounts: [
        { label: isIn ? "الوارد" : "الصادر", value: money(result.amount), format: "money", emphasis: true },
      ],
      effects,
      journal: entry
        ? {
            label: `قيد الحركة ${entry.entryNumber}`,
            lines,
            total: lines.reduce((sum, line) => sum + line.debit, 0),
          }
        : null,
      warnings: [
        isIn
          ? "الوارد ده بيتسجل إيراد ورشة، مش إيراد بيع — لو هو تحصيل فاتورة، سجّله من شاشة التحصيل."
          : "الصادر ده بيتسجل مصروف ورشة في اليومية وفي شاشة المصروفات كمان.",
      ],
    };
  });
}
