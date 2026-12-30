import { previewInRollback } from "@/lib/preview";
import { updateInvestor, type UpdateInvestorInput } from "@/lib/investors/update-investor";
import { CONTRIBUTION_TYPE_LABELS } from "@/lib/investors/capital-posting";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing an investor will do, before it does it.
 *
 * Two figures can change: his capital, and the monthly profit his share of every
 * future distribution is computed from. Raising the capital follows the
 * contribution type — a receipt into a treasury, or an opening-balances entry
 * with no treasury movement. Changing the type of a recorded contribution closes
 * out what it posted and posts the full amount again, and the window says so
 * before anything moves.
 */
export async function previewUpdateInvestor(input: UpdateInvestorInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await updateInvestor({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const capitalBefore = money(Number(input.current.investedAmount) || 0);
    const capitalAfter = money(Number(result.investor.investedAmount ?? capitalBefore));
    const profitBefore = money(Number(input.current.monthlyProfit) || 0);
    const profitAfter = money(Number(result.investor.monthlyProfit) || 0);
    const raisesCapital = result.additionalCapital > 0;
    const typeChanged = result.typeChangedFrom !== null;

    const effects: ImpactPreview["effects"] = [
      {
        label: "رأس المال",
        before: capitalBefore,
        after: capitalAfter,
        format: "money",
        note: raisesCapital
          ? result.contributionType === "OPENING"
            ? "الزيادة بتتسجل بقيد أرصدة افتتاحية — مفيش حركة خزينة"
            : "الزيادة بتتسجل بسند قبض في خزينة الشركة"
          : "رأس المال ما قلش — التخفيض محتاج سند صرف من الخزينة",
      },
      {
        label: "الربح الشهري المتفق عليه",
        before: profitBefore,
        after: profitAfter,
        format: "money",
        note: "بيتطبق على التوزيعات اللي لسه ما اتسجلتش",
      },
    ];

    if (typeChanged) {
      effects.push({
        label: "نوع المساهمة",
        before: CONTRIBUTION_TYPE_LABELS[result.typeChangedFrom as keyof typeof CONTRIBUTION_TYPE_LABELS],
        after: CONTRIBUTION_TYPE_LABELS[result.contributionType],
        note:
          "المساهمة القديمة بتتقفل بقيد عكسي بالسبب اللي كتبته، والمبلغ كله بيتسجل من جديد بالنوع الجديد — مفيش حذف",
      });
    }

    if (raisesCapital) {
      effects.push({
        label: result.contributionType === "OPENING" ? "قيد رأس المال الإضافي" : "سند قبض رأس المال الإضافي",
        before: "—",
        after:
          result.contributionType === "OPENING"
            ? "قيد مساهمات مستثمرين بدون خزينة / مستحق للمستثمرين"
            : result.receiptNumber
              ? `سند ${result.receiptNumber} — ${result.treasuryName ?? ""}`.replace(/\s+/g, " ").trim()
              : "هيتسجل في خزينة الشركة",
        note:
          result.contributionType === "OPENING"
            ? "الخزينة وحساب الصندوق 1001 مش بيتحركوا"
            : "الخزينة هتزيد بالمبلغ ده في نفس الحفظ",
      });
    }

    return {
      kind: "تعديل مستثمر",
      reference: String(result.investor.name ?? input.current.name),
      party: { label: "المستثمر", name: String(result.investor.name ?? input.current.name) },
      amounts: [
        { label: "رأس المال بعد التعديل", value: capitalAfter, format: "money", emphasis: true },
        { label: "الربح الشهري بعد التعديل", value: profitAfter, format: "money" },
      ],
      effects,
      warnings:
        profitAfter <= 0
          ? ["الربح الشهري 0: المستثمر مش هياخد أي حصة من توزيع الأرباح لحد ما تحدد له ربح شهري أكبر من صفر."]
          : [],
    };
  });
}
