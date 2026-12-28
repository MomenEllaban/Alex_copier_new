import { previewInRollback } from "@/lib/preview";
import { resolveCustomerOpeningAccounts } from "@/lib/accounting/customer-opening-line";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a customer with a debt will do, before it does it.
 *
 * A debt typed on the create form is an opening balance: it posts a receivable
 * against «أرصدة افتتاحية», and it lands on the customer's card and his ledger row
 * together. The window shows that line and the balance it produces, and it is
 * where a missing chart of accounts is said out loud — before the save, not after.
 */
export async function previewCreateCustomer(input: {
  companyId: string;
  customerName: string;
  openingDebt: number;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const amount = Math.round(Number(input.openingDebt) * 100) / 100;
    const accounts = await resolveCustomerOpeningAccounts(tx, input.companyId);
    const rows = await (tx as unknown as typeof import("@/lib/prisma").prisma).account.findMany({
      where: { id: { in: [accounts.receivableAccountId, accounts.equityAccountId] } },
      select: { id: true, code: true, name: true },
    });
    const nameOf = (id: string) => {
      const row = rows.find((a) => a.id === id);
      return row ? `${row.code} ${row.name}` : id;
    };

    return {
      kind: "عميل جديد برصيد افتتاحي",
      reference: input.customerName,
      party: { label: "العميل", name: input.customerName },
      amounts: [
        { label: "المديونية اللي هتتسجل عليه", value: amount, format: "money", emphasis: true },
        { label: "رصيده بعد الحفظ", value: amount, format: "money" },
      ],
      effects: [
        {
          label: "رصيد العميل",
          before: 0,
          after: amount,
          format: "money",
          note: "ده رصيد افتتاحي بيتسجل على حساب العميل، مش مجرد رقم في الخانة",
        },
        {
          label: "العميل هيتسجل",
          before: "—",
          after: input.customerName,
          note: "مع كارت العميل وسطر حسابه في الشركة",
        },
      ],
      journal: {
        label: "القيد اللي هيتسجل",
        lines: [
          { account: nameOf(accounts.receivableAccountId), debit: amount, credit: 0 },
          { account: nameOf(accounts.equityAccountId), debit: 0, credit: amount },
        ],
        total: amount,
      },
      warnings: [
        "الرصيد الافتتاحي بيتسجل مرة واحدة. أي تصحيح بعد كده بيكون بسند أو من شاشة الأرصدة الافتتاحية، مش بتعديل الخانة.",
      ],
    };
  });
}
