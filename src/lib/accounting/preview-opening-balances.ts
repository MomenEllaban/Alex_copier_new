import { previewInRollback } from "@/lib/preview";
import { postOpeningBalances } from "@/lib/accounting/opening-balances-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What posting opening balances will do, before it does it.
 *
 * The save posts one dated entry — customers, stock and cash on the debit side,
 * suppliers on the credit, and the rest to «3900 أرصدة افتتاحية» — and then
 * writes each customer's card and ledger, each supplier's ledger, each treasury's
 * opening balance and each shelf's quantity.
 *
 * The window runs that same function inside a transaction it throws away and
 * reads the entry back out of it: the lines, the balancing figure and the stored
 * opening lines are the save's own, not a second version of the same arithmetic.
 */
const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

export async function previewOpeningBalances(options: {
  companyId: string;
  body: Record<string, unknown>;
}): Promise<ImpactPreview> {
  const { companyId, body } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await postOpeningBalances({ companyId, body, client: tx as never });

    const entry = await tx.journalEntry.findUnique({
      where: { id: result.entryId },
      include: {
        items: { include: { account: { select: { name: true, code: true } } } },
        openingBalanceLines: { select: { kind: true, amount: true, quantity: true } },
      },
    });
    if (!entry) throw new Error("لم يتم إنشاء القيد الافتتاحي");

    const lines = entry.items.map((item) => ({
      account: item.account?.name ?? "",
      debit: money(item.debit),
      credit: money(item.credit),
    }));
    const debit = money(lines.reduce((sum, line) => sum + line.debit, 0));
    const credit = money(lines.reduce((sum, line) => sum + line.credit, 0));
    const difference = money(result.difference);

    const byKind = (kind: string) => entry.openingBalanceLines.filter((line) => line.kind === kind);
    const customers = byKind("CUSTOMER");
    const suppliers = byKind("SUPPLIER");
    const treasuries = byKind("TREASURY");
    const stock = byKind("STOCK");

    const sum = (rows: { amount?: number | null }[]) => money(rows.reduce((total, row) => total + money(row.amount), 0));
    const stockQuantity = stock.reduce((total, row) => total + Number(row.quantity ?? 0), 0);
    const equityLine = lines.find((line) => line.credit === Math.abs(difference) || line.debit === Math.abs(difference));

    return {
      kind: "تسجيل الأرصدة الافتتاحية",
      reference: entry.entryNumber,
      party: null,
      amounts: [
        { label: "أرصدة العملاء", value: sum(customers) },
        { label: "قيمة المخزون الافتتاحي", value: lines.find((l) => l.account.includes("مخزون"))?.debit ?? 0 },
        { label: "النقدية الافتتاحية", value: sum(treasuries) },
        { label: "أرصدة الموردين", value: sum(suppliers) },
        {
          label: "الفرق على حساب الأرصدة الافتتاحية",
          value: Math.abs(difference),
          emphasis: true,
        },
      ],
      effects: [
        { label: "عملاء", before: "—", after: customers.length, format: "count" },
        { label: "موردون", before: "—", after: suppliers.length, format: "count" },
        { label: "خزائن", before: "—", after: treasuries.length, format: "count" },
        {
          label: "أصناف المخزون",
          before: "—",
          after: stock.length,
          format: "count",
          note: stockQuantity > 0 ? `${stockQuantity} وحدة على الأرفف` : undefined,
        },
        {
          label: "بطاقات العملاء والخزائن والأرفف",
          before: "—",
          after: "بتتحدّث بالأرقام دي",
          note: "رصيد كل عميل، ورصيد كل خزينة، وكمية كل صنف على الرف",
        },
        {
          label: "القيد المحاسبي",
          before: "لا يوجد",
          after: `${entry.entryNumber} — ${lines.length} سطر`,
          note: `مدين ${debit} · دائن ${credit} — الفرق على ${equityLine?.account ?? "الأرصدة الافتتاحية"}`,
        },
      ],
      journal: { label: `قيد الأرصدة الافتتاحية ${entry.entryNumber}`, lines, total: debit },
      warnings: [
        ...(Math.abs(debit - credit) > 0.005
          ? [`القيد مش متوازن: مدين ${debit} ودائن ${credit} — الحفظ هيرفض.`]
          : []),
        "رقم القيد في النافذة هو الرقم اللي الحفظ هيديه للقيد — القيد بيتسجل في الترانزاكشن بتاعة الحفظ.",
      ],
    };
  });
}
