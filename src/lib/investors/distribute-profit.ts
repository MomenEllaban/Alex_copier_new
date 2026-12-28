import { prisma } from "@/lib/prisma";
import { AccountingError } from "@/lib/accounting/journal";

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Distribute a company's profit for one cycle.
 *
 * Profit is split by each investor's agreed monthly profit — the amount the owner
 * agreed to take each month — never by an ownership percentage. A few piastres of
 * rounding belong to the last investor, not to nobody, so the shares always add up
 * to the total that was typed. One distribution per company per cycle date: saving
 * the same month twice doubled every investor's owed balance with no warning.
 *
 * It lives here so the window can run the same save inside a transaction it throws
 * away and show each investor's share before it is recorded.
 */
export type ProfitShare = { investorId: string; investorName: string; amount: number };

export type ProfitDistribution = {
  cycleId: string;
  cycleDate: string;
  totalProfit: number;
  allocated: number;
  totalMonthlyProfit: number;
  shares: ProfitShare[];
};

export async function distributeInvestorProfit(input: {
  companyId: string;
  cycleDate: Date;
  totalProfit: number;
  notes: string | null;
  client?: typeof prisma;
}): Promise<ProfitDistribution> {
  const db = (input.client ?? prisma) as typeof prisma;

  const dayStart = new Date(
    Date.UTC(input.cycleDate.getUTCFullYear(), input.cycleDate.getUTCMonth(), input.cycleDate.getUTCDate()),
  );
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const duplicate = await db.investorDistributionCycle.findFirst({
    where: {
      cycleDate: { gte: dayStart, lt: dayEnd },
      distributions: { some: { investor: { companyId: input.companyId } } },
    },
    select: { id: true },
  });
  if (duplicate) {
    throw new AccountingError(
      `يوجد توزيع أرباح مسجل بالفعل لهذه الشركة في نفس التاريخ (${input.cycleDate.toISOString().slice(0, 10)}). احذف التوزيع السابق قبل إعادة التوزيع.`,
      "DUPLICATE_CYCLE",
      409,
    );
  }

  const investors = await db.investor.findMany({ where: { isActive: true, companyId: input.companyId } });
  const totalMonthlyProfit = round2(
    investors.reduce((sum, inv) => sum + Math.max(0, Number(inv.monthlyProfit) || 0), 0),
  );
  if (totalMonthlyProfit <= 0) {
    throw new AccountingError(
      "مفيش مستثمر نشط في الشركة دي له ربح شهري أكبر من صفر. حدد الربح الشهري للمستثمرين قبل توزيع الأرباح.",
      "NO_MONTHLY_PROFIT",
      400,
    );
  }

  const shares = investors
    .map((investor) => ({
      investorId: investor.id,
      investorName: investor.name,
      amount: round2(
        (input.totalProfit * Math.max(0, Number(investor.monthlyProfit) || 0)) / totalMonthlyProfit,
      ),
    }))
    .filter((share) => share.amount > 0);

  if (shares.length === 0) {
    throw new AccountingError(
      "إجمالي الربح صغير جدًا على نسب الأرباح الشهرية المسجلة، فمفيش حصة تستحق لأي مستثمر.",
      "NO_ALLOCATABLE_SHARE",
      400,
    );
  }

  const allocated = round2(shares.reduce((sum, share) => sum + share.amount, 0));
  const roundingDifference = round2(input.totalProfit - allocated);
  if (roundingDifference !== 0) {
    // A few piastres of rounding belong to the last investor, not to nobody.
    shares[shares.length - 1].amount = round2(shares[shares.length - 1].amount + roundingDifference);
  }

  const cycle = await db.investorDistributionCycle.create({
    data: {
      companyId: input.companyId,
      cycleDate: input.cycleDate,
      totalProfit: input.totalProfit,
      notes: input.notes ?? undefined,
      distributions: {
        create: shares.map((share) => ({ investorId: share.investorId, amount: share.amount })),
      },
    },
    select: { id: true, cycleDate: true },
  });

  return {
    cycleId: cycle.id,
    // The row knows the date it was saved with; a client that returns only the id
    // still gets the date that was asked for.
    cycleDate: new Date(cycle.cycleDate ? new Date(cycle.cycleDate) : input.cycleDate).toISOString(),
    totalProfit: round2(input.totalProfit),
    allocated: round2(shares.reduce((sum, share) => sum + share.amount, 0)),
    totalMonthlyProfit,
    shares,
  };
}
