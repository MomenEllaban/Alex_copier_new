import { previewInRollback } from "@/lib/preview";
import { createInvestor, type CreateInvestorInput } from "@/lib/investors/create-investor";
import { CONTRIBUTION_TYPE_LABELS } from "@/lib/investors/capital-posting";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What registering an investor will do, before it does it.
 *
 * Two things happen at once: the record appears, and the capital is recorded the
 * way the accountant chose — a receipt voucher into a chosen treasury, or
 * opening balances with no treasury movement at all. The window names which one,
 * the amount, and the treasury when there is one, from the save's own run.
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
    const postsOpening = result.capitalEntryId !== null;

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
          label: "نوع المساهمة",
          before: "—",
          after: CONTRIBUTION_TYPE_LABELS[result.contributionType],
          note:
            result.contributionType === "OPENING"
              ? "الفلوس مش هتدخل الخزينة: القيد مدين «مساهمات مستثمرين بدون خزينة» (1950) / دائن «مستحق للمستثمرين»"
              : result.contributionType === "CASH"
                ? "الفلوس هتدخل الخزينة بسند قبض، والقيد مدين الخزينة / دائن «مستحق للمستثمرين»"
                : "المبلغ هيتسجل على كارت المستثمر بس، من غير أي قيد",
        },
        {
          label: "أثر رأس المال على الخزينة",
          before: "—",
          after: receiptsCapital
            ? `سند ${result.capitalReceiptNumber ?? ""} — ${treasury?.name ?? ""}`.replace(/\s+/g, " ").trim()
            : postsOpening
              ? "مفيش حركة خزينة — قيد على حساب المساهمات بدون خزينة بس"
              : "مفيش — المبلغ مش بيتسجل في الدفاتر",
          note: receiptsCapital
            ? "رأس المال هيزود الخزينة بالمبلغ ده في نفس الحفظ"
            : postsOpening
              ? "الخزينة وحساب الصندوق 1001 هيفضلوا زي ما هما"
              : "المبلغ مسجّل على الكارت بس، ومش بيظهر في أي حساب",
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
