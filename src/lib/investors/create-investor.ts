import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postTreasuryTransaction } from "@/lib/treasury";
import { zeroMonthlyProfitWarning } from "@/lib/investor-warnings";

/**
 * Register an investor, with his capital receipt if he brought capital.
 *
 * The capital is real money: it posts a receipt voucher into the treasury the
 * accountant chose, in the same transaction as the record. The investor row and
 * the money therefore arrive together or not at all.
 *
 * It lives here so the window can run the same save inside a transaction it
 * throws away and show the receipt — the treasury and the amount — before the
 * money moves.
 */
export type CreateInvestorInput = {
  name: string;
  phone: string | null;
  companyId: string;
  investedAmount: number;
  monthlyProfit: number;
  postCapitalReceipt: boolean;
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
  capitalReceiptId: string | null;
  capitalReceiptNumber: string | null;
  warnings: { code: string; message: string }[];
};

export async function createInvestor(input: CreateInvestorInput): Promise<CreatedInvestor> {
  const runOn = async (db: AuditTx): Promise<CreatedInvestor> => {
    const created = await db.investor.create({
      data: {
        name: input.name.trim(),
        phone: input.phone,
        companyId: input.companyId,
        investedAmount: input.investedAmount,
        monthlyProfit: input.monthlyProfit,
      },
      include: { distributions: true, company: { select: { id: true, name: true, nameAr: true } } },
    });

    // Creating the record with capital posts a receipt voucher so the money
    // shows in the treasury. Historical capital that never passed through the
    // treasury can skip it explicitly.
    let capitalReceiptId: string | null = null;
    let capitalReceiptNumber: string | null = null;
    if (input.investedAmount > 0 && input.postCapitalReceipt && input.treasuryId) {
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

    return {
      id: created.id,
      name: created.name,
      companyId: created.companyId,
      investedAmount: Number(created.investedAmount ?? 0),
      monthlyProfit: Number(created.monthlyProfit ?? 0),
      capitalReceiptId,
      capitalReceiptNumber,
      warnings: input.monthlyProfit <= 0 ? [zeroMonthlyProfitWarning()] : [],
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
