import { previewInRollback } from "@/lib/preview";
import { payInvestor, type PayInvestorInput } from "@/lib/investors/pay-investor";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What paying an investor will do, before the cash leaves.
 *
 * A payment is a voucher out of a treasury: the box drops, the investor's
 * statement drops, and anything above what he is owed becomes an advance. The
 * window runs the same payment inside a transaction it throws away and shows the
 * voucher number, the treasury, the amount and the balance on both sides.
 */
export async function previewPayInvestor(
  input: PayInvestorInput & { investorName: string; dueBalance: number; overage: number },
): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await payInvestor({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;
    const dueAfter = money(input.dueBalance - input.amount);

    return {
      kind: "صرف أرباح مستثمر",
      reference: result.voucherNumber ?? undefined,
      party: { label: "المستثمر", name: input.investorName },
      amounts: [
        { label: "المبلغ المصروف", value: money(input.amount), format: "money", emphasis: true },
        { label: "المستحق بعد الصرف", value: dueAfter, format: "money" },
      ],
      effects: [
        {
          label: "الخزينة",
          before: "—",
          after: result.treasuryName ? `${result.treasuryName} (− ${money(input.amount)})` : "خزينة الشركة",
          note: result.voucherNumber
            ? `سند صرف رقم ${result.voucherNumber} بيتسجل في نفس الحفظ`
            : "سند الصرف بيتسجل في نفس الحفظ",
        },
        {
          label: "رصيد المستثمر المستحق",
          before: money(input.dueBalance),
          after: dueAfter,
          format: "money",
          note: "الصرف بينقص المستحق، ومش بيلمس رأس المال",
        },
        {
          label: "تاريخ الصرف",
          before: "—",
          after: formatEgyptDateDDMMYYYY(new Date(input.transactionDate)),
        },
      ],
      warnings:
        input.overage > 0
          ? [
              `المبلغ أكبر من المستحق بـ ${money(input.overage)} ج.م — الفرق هيتحسب دفعة مقدمة للمستثمر.`,
            ]
          : [],
    };
  });
}
