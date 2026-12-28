import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { ensureDefaultTreasury, postTreasuryTransaction } from "@/lib/treasury";

/**
 * Edit an investor.
 *
 * Raising his capital is money: the difference posts an additional receipt into
 * the company's main treasury, in the same transaction as the edit. Lowering it
 * is refused by the route, because capital only leaves through a payment
 * voucher.
 *
 * It lives here so the window can run the same save inside a transaction it
 * throws away and show the additional capital, the treasury it lands in and the
 * voucher number before the money moves.
 */
export type UpdateInvestorInput = {
  id: string;
  data: Record<string, unknown>;
  postCapitalReceipt: boolean;
  actorId: string;
  current: {
    id: string;
    name: string;
    companyId: string | null;
    investedAmount: number;
    monthlyProfit: number;
  };
  client?: typeof prisma;
};

export type UpdatedInvestor = {
  investor: Record<string, unknown> & { id: string; name: string; monthlyProfit: number };
  additionalCapital: number;
  treasuryName: string | null;
  receiptNumber: string | null;
};

export async function updateInvestor(input: UpdateInvestorInput): Promise<UpdatedInvestor> {
  const runOn = async (db: AuditTx): Promise<UpdatedInvestor> => {
    const nextCapital = Number(input.data.investedAmount ?? input.current.investedAmount);
    const additionalCapital = Number((nextCapital - Number(input.current.investedAmount)).toFixed(2));
    let treasuryName: string | null = null;
    let receiptNumber: string | null = null;

    if (additionalCapital > 0 && input.postCapitalReceipt) {
      const companyId = String(input.data.companyId ?? input.current.companyId);
      if (companyId !== input.current.companyId) {
        throw Object.assign(new Error("الشركة لا تتغير أثناء ترحيل مساهمة رأس مال مستثمر"), {
          code: "CAPITAL_COMPANY_MISMATCH",
        });
      }
      const treasury = await ensureDefaultTreasury(db, companyId);
      treasuryName = treasury.name ?? null;
      const posted = await postTreasuryTransaction(db, {
        companyId,
        treasuryId: treasury.id,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: additionalCapital,
        description: `مساهمة إضافية في رأس المال (${input.current.name})`,
        partyType: "INVESTOR",
        investorId: input.id,
        createdBy: input.actorId,
        skipSideEffects: true,
      });
      receiptNumber = posted?.voucherNumber ?? null;
    }

    const investor = await db.investor.update({
      where: { id: input.id },
      data: input.data,
      include: { company: { select: { id: true, name: true, nameAr: true } } },
    });

    return {
      investor: investor as unknown as UpdatedInvestor["investor"],
      additionalCapital,
      treasuryName,
      receiptNumber,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
