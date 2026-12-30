import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postTreasuryTransaction } from "@/lib/treasury";
import { zeroMonthlyProfitWarning } from "@/lib/investor-warnings";
import { postOpeningCapitalEntry, type ContributionType } from "@/lib/investors/capital-posting";

/**
 * Register an investor, with his capital recorded the way the money arrived.
 *
 * CASH: the capital is real money in the box — it posts a receipt voucher into
 * the treasury the accountant chose, in the same transaction as the record.
 * OPENING: the money was spent on the business before the system existed — it
 * posts «أرصدة افتتاحية» against «مستحق للمستثمرين» and moves no cash at all.
 * NONE: nothing is posted.
 *
 * The investor row and the posting therefore arrive together or not at all.
 *
 * It lives here so the window can run the same save inside a transaction it
 * throws away and show the receipt (or the entry) before anything moves.
 */
export type CreateInvestorInput = {
  name: string;
  phone: string | null;
  companyId: string;
  investedAmount: number;
  monthlyProfit: number;
  contributionType: ContributionType;
  treasuryId: string | null;
  actorId: string;
  client?: typeof prisma;
};

export type CreatedInvestor = {
  id: string;
  name: string;
  companyId: string | null;
  investedAmount: number;
  monthlyProfit: number;
  contributionType: ContributionType;
  capitalReceiptId: string | null;
  capitalReceiptNumber: string | null;
  capitalEntryId: string | null;
  warnings: { code: string; message: string }[];
};

export async function createInvestor(input: CreateInvestorInput): Promise<CreatedInvestor> {
  const runOn = async (db: AuditTx): Promise<CreatedInvestor> => {
    const hasCapital = input.investedAmount > 0;
    const contributionType: ContributionType = hasCapital ? input.contributionType : "NONE";

    const created = await db.investor.create({
      data: {
        name: input.name.trim(),
        phone: input.phone,
        companyId: input.companyId,
        investedAmount: input.investedAmount,
        monthlyProfit: input.monthlyProfit,
        capitalContributionType: contributionType === "NONE" ? null : contributionType,
      },
      include: { distributions: true, company: { select: { id: true, name: true, nameAr: true } } },
    });

    // Cash capital posts a receipt voucher so the money shows in the treasury.
    let capitalReceiptId: string | null = null;
    let capitalReceiptNumber: string | null = null;
    if (hasCapital && contributionType === "CASH" && input.treasuryId) {
      const posted = await postTreasuryTransaction(db, {
        companyId: input.companyId,
        treasuryId: input.treasuryId,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: input.investedAmount,
        description: `مساهمة رأس مال (${created.name})`,
        partyType: "INVESTOR",
        investorId: created.id,
        createdBy: input.actorId,
        skipSideEffects: true,
      });
      capitalReceiptId = posted?.id ?? null;
      capitalReceiptNumber = posted?.voucherNumber ?? null;
    }

    // Capital that never reached the box posts opening balances instead, so the
    // company still owes the investor and the cash figure stays true.
    let capitalEntryId: string | null = null;
    if (hasCapital && contributionType === "OPENING") {
      capitalEntryId = await postOpeningCapitalEntry(db, {
        companyId: input.companyId,
        investorId: created.id,
        investorName: created.name,
        amount: input.investedAmount,
      });
    }

    return {
      id: created.id,
      name: created.name,
      companyId: created.companyId,
      investedAmount: Number(created.investedAmount ?? 0),
      monthlyProfit: Number(created.monthlyProfit ?? 0),
      contributionType,
      capitalReceiptId,
      capitalReceiptNumber,
      capitalEntryId,
      warnings: input.monthlyProfit <= 0 ? [zeroMonthlyProfitWarning()] : [],
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
