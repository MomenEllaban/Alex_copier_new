import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { ensureDefaultTreasury, postTreasuryTransaction, validateTreasuryForCompany } from "@/lib/treasury";

/**
 * Pay an investor.
 *
 * The payment is a PAYMENT voucher out of a treasury: cash leaves the company
 * and the investor's statement drops by the same amount. Paying more than he is
 * owed turns the difference into an advance, which the route asks about before
 * this runs.
 *
 * It lives here so the window can run the same payment inside a transaction it
 * throws away and show the treasury, the amount and the statement before the
 * cash moves.
 */
export type PayInvestorInput = {
  investorId: string;
  companyId: string;
  treasuryId: string | null;
  amount: number;
  transactionDate: Date;
  description: string;
  actorId: string;
  clientRequestId: string | null;
  allowNegativeOverride: boolean;
  /** The accountant's acceptance of an overdraft, with the reason they wrote. */
  confirmInsufficientBalance?: boolean;
  insufficientBalanceReason?: string | null;
  client?: typeof prisma;
};

export type PaidInvestor = {
  id: string;
  voucherNumber: string | null;
  amount: number;
  treasuryId: string;
  treasuryName: string | null;
  transactionDate: string | null;
};

export async function payInvestor(input: PayInvestorInput): Promise<PaidInvestor> {
  const runOn = async (db: AuditTx): Promise<PaidInvestor> => {
    let resolvedTreasuryId = input.treasuryId;
    resolvedTreasuryId = await validateTreasuryForCompany(db, resolvedTreasuryId, input.companyId);
    let treasuryName: string | null = null;
    if (!resolvedTreasuryId) {
      const def = await ensureDefaultTreasury(db, input.companyId);
      resolvedTreasuryId = def.id;
      treasuryName = def.name ?? null;
    } else {
      const treasury = await db.treasury.findFirst({
        where: { id: resolvedTreasuryId },
        select: { name: true },
      });
      treasuryName = treasury?.name ?? null;
    }

    const posted = await postTreasuryTransaction(db, {
      companyId: input.companyId,
      treasuryId: resolvedTreasuryId,
      direction: "OUT",
      voucherType: "PAYMENT",
      amount: input.amount,
      transactionDate: input.transactionDate,
      description: input.description,
      partyType: "INVESTOR",
      investorId: input.investorId,
      createdBy: input.actorId,
      clientRequestId: input.clientRequestId,
      allowNegativeOverride: input.allowNegativeOverride,
      confirmInsufficientBalance: input.confirmInsufficientBalance ?? false,
      insufficientBalanceReason: input.insufficientBalanceReason ?? undefined,
    });

    return {
      id: posted.id,
      voucherNumber: posted.voucherNumber ?? null,
      amount: Number(posted.amount ?? input.amount),
      treasuryId: resolvedTreasuryId,
      treasuryName,
      transactionDate: posted.transactionDate
        ? new Date(posted.transactionDate).toISOString()
        : input.transactionDate.toISOString(),
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 20000 });
}
