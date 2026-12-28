import { previewInRollback } from "@/lib/preview";
import { distributeInvestorProfit } from "@/lib/investors/distribute-profit";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What distributing a cycle's profit will do, before it does it.
 *
 * Every investor's share is money the company owes him, so the window shows each
 * one, the total, and that the rounding goes to the last investor rather than
 * disappearing. The shares are computed by the save's own function inside a
 * transaction it throws away.
 */
export async function previewDistributeProfit(input: {
  companyId: string;
  cycleDate: Date;
  totalProfit: number;
  notes: string | null;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await distributeInvestorProfit({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    return {
      kind: "توزيع أرباح المستثمرين",
      reference: formatEgyptDateDDMMYYYY(new Date(result.cycleDate)),
      party: null,
      amounts: [
        { label: "إجمالي الربح", value: money(result.totalProfit), format: "money", emphasis: true },
        { label: "الموزع", value: money(result.allocated), format: "money" },
      ],
      effects: [
        {
          label: "المستثمرون",
          before: 0,
          after: result.shares.length,
          format: "count",
          note: "كل مستثمر ليه ربح شهري متفق عليه بياخد حصته بنسبته",
        },
        {
          label: "إجمالي الأرباح الشهرية المتفق عليها",
          before: "—",
          after: money(result.totalMonthlyProfit),
          format: "money",
          note: "التوزيع بيتقسم على الأرباح الشهرية، مش على نسب ملكية",
        },
        {
          label: "التاريخ",
          before: "—",
          after: formatEgyptDateDDMMYYYY(new Date(result.cycleDate)),
          note: "توزيع واحد للشركة في نفس التاريخ — التاني بيترفض",
        },
      ],
      journal: {
        label: "حصص المستثمرين",
        lines: result.shares.map((share) => ({
          account: share.investorName,
          debit: money(share.amount),
          credit: 0,
        })),
        total: money(result.allocated),
      },
      warnings: [
        "الحصص بتتسجل على كل مستثمر كفلوس مستحقة له — مش بتتحرك من الخزينة لحد ما تتصرف.",
      ],
    };
  });
}
