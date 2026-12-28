import { previewInRollback } from "@/lib/preview";
import { createInvestor, type CreateInvestorInput } from "@/lib/investors/create-investor";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What registering an investor will do, before it does it.
 *
 * Two things happen at once: the record appears, and — when he brought capital
 * and the receipt box is ticked — a receipt voucher puts that capital into a
 * chosen treasury. The dialog only said "add"; now the window names the treasury
 * and the amount the money lands as, from the save's own run.
 */
export async function previewCreateInvestor(input: CreateInvestorInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await createInvestor({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const treasury = input.treasuryId
      ? await (tx as unknown as typeof import("@/lib/prisma").prisma).treasury.findFirst({
          where: { id: input.treasuryId },
          select: { name: true },
        })
      : null;

    const receiptsCapital = result.capitalReceiptId !== null;

    return {
      kind: "مستثمر جديد",
      reference: result.name,
      party: { label: "المستثمر", name: result.name },
      amounts: [
        { label: "رأس المال", value: money(result.investedAmount), format: "money", emphasis: true },
        { label: "الربح الشهري المتفق عليه", value: money(result.monthlyProfit), format: "money" },
      ],
      effects: [
        {
          label: receiptsCapital ? "سند قبض رأس المال" : "سند قبض رأس المال",
          before: "—",
          after: receiptsCapital
            ? `سند ${result.capitalReceiptNumber ?? ""} في خزينة ${treasury?.name ?? ""}`.replace(/\s+/g, " ").trim()
            : "مفيش — المبلغ مش داخل الخزينة",
          note: receiptsCapital
            ? "رأس المال هيزود الخزينة بالمبلغ ده في نفس الحفظ"
            : "علامة سند القبض مش مختارة، فالمبلغ بيتسجل كرأس مال قديم ومش بيدخل الخزينة",
        },
        {
          label: "حصة المستثمر من توزيع الأرباح",
          before: "—",
          after: money(result.monthlyProfit),
          format: "money",
          note: "التوزيع بيتقسم على الأرباح الشهرية المتفق عليها",
        },
      ],
      warnings:
        result.monthlyProfit <= 0
          ? ["الربح الشهري 0: المستثمر هيتسجل لكن مش هياخد أي حصة من توزيع الأرباح لحد ما تحدد له ربح شهري أكبر من صفر."]
          : [],
    };
  });
}
