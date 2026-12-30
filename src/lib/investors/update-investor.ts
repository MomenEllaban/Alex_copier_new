import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { ensureDefaultTreasury, postTreasuryTransaction, reverseTreasuryTransaction } from "@/lib/treasury";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import {
  INVESTOR_OPENING_REF,
  INVESTOR_OPENING_REVERSAL_REF,
  postOpeningCapitalEntry,
  type ContributionType,
} from "@/lib/investors/capital-posting";

/**
 * Edit an investor.
 *
 * Raising his capital is money and follows the contribution type: cash posts an
 * additional receipt into the treasury, an opening contribution posts another
 * «أرصدة افتتاحية» entry, and neither happens without a posting when the type is
 * NONE. Lowering capital is refused by the route, because capital only leaves
 * through a payment voucher.
 *
 * Changing the type of a contribution that is already recorded is never a silent
 * switch: what the old type posted is closed out with a reversing entry carrying
 * the accountant's reason, and the new type posts the full amount again. The
 * ledger keeps both stories.
 *
 * It lives here so the window can run the same save inside a transaction it
 * throws away and show the additional capital, the receipt or entry it posts and
 * the voucher number before anything moves.
 */
export type UpdateInvestorInput = {
  id: string;
  data: Record<string, unknown>;
  contributionType: ContributionType;
  /** The type the caller asked for, or null when the request did not mention it. */
  requestedContributionType: ContributionType | null;
  treasuryId: string | null;
  reason: string | null;
  actorId: string;
  current: {
    id: string;
    name: string;
    companyId: string | null;
    investedAmount: number;
    monthlyProfit: number;
    contributionType: ContributionType | null;
  };
  client?: typeof prisma;
};

export type UpdatedInvestor = {
  investor: Record<string, unknown> & { id: string; name: string; monthlyProfit: number };
  additionalCapital: number;
  treasuryName: string | null;
  receiptNumber: string | null;
  contributionType: ContributionType;
  typeChangedFrom: ContributionType | null;
  reversedReceipts: number;
  capitalEntryId: string | null;
};

export async function updateInvestor(input: UpdateInvestorInput): Promise<UpdatedInvestor> {
  const runOn = async (db: AuditTx): Promise<UpdatedInvestor> => {
    const nextCapital = Number(input.data.investedAmount ?? input.current.investedAmount);
    const additionalCapital = Number((nextCapital - Number(input.current.investedAmount)).toFixed(2));
    const currentType: ContributionType = input.current.contributionType ?? "NONE";
    const nextType: ContributionType = nextCapital > 0 ? input.contributionType : "NONE";
    const companyId = String(input.data.companyId ?? input.current.companyId ?? "");
    if (companyId !== input.current.companyId && additionalCapital !== 0) {
      throw Object.assign(new Error("الشركة لا تتغير أثناء ترحيل مساهمة رأس مال مستثمر"), {
        code: "CAPITAL_COMPANY_MISMATCH",
      });
    }

    let treasuryName: string | null = null;
    let receiptNumber: string | null = null;
    let reversedReceipts = 0;
    let capitalEntryId: string | null = null;

    // A type change is only what the caller asked for: a request that never
    // mentions the type (a rename, a new monthly figure) leaves the recorded one
    // exactly as it is, and a row written before the choice existed stays NULL.
    const typeChanges =
      input.requestedContributionType !== null &&
      input.requestedContributionType !== (input.current.contributionType ?? null) &&
      Number(input.current.investedAmount) > 0;
    if (typeChanges) {
      const reason = input.reason?.trim() ?? "";
      if (reason.length < 3) {
        throw Object.assign(new Error("تغيير نوع مساهمة مسجّلة لازم يكون بقيود تصحيح — اكتب سبب التغيير الأول."), {
          code: "CAPITAL_TYPE_REASON_REQUIRED",
        });
      }

      // Close out what the old type posted, with the reason on the reversal.
      if (currentType === "CASH") {
        reversedReceipts = await reverseCapitalReceipts(db, input, reason);
      } else if (currentType === "OPENING") {
        await closeOutJournalEntries(db as never, {
          referenceTypes: [INVESTOR_OPENING_REF],
          referenceId: input.id,
          companyId,
          reason: `تغيير نوع المساهمة: ${reason}`,
          reversalReferenceType: INVESTOR_OPENING_REVERSAL_REF,
        });
      }

      // Post the full recorded capital again under the new type.
      if (nextType === "CASH") {
        const treasury = input.treasuryId
          ? await db.treasury.findFirst({ where: { id: input.treasuryId, companyId }, select: { id: true, name: true } })
          : await ensureDefaultTreasury(db, companyId);
        if (!treasury) {
          throw Object.assign(new Error("الخزينة المختارة مش تابعة للشركة دي."), { code: "TREASURY_NOT_FOUND" });
        }
        treasuryName = treasury.name ?? null;
        const posted = await postTreasuryTransaction(db, {
          companyId,
          treasuryId: treasury.id,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: nextCapital,
          description: `مساهمة رأس مال (${input.current.name}) — تحويل نوع المساهمة إلى نقدية`,
          partyType: "INVESTOR",
          investorId: input.id,
          createdBy: input.actorId,
          skipSideEffects: true,
        });
        receiptNumber = posted?.voucherNumber ?? null;
      } else if (nextType === "OPENING") {
        capitalEntryId = await postOpeningCapitalEntry(db, {
          companyId,
          investorId: input.id,
          investorName: input.current.name,
          amount: nextCapital,
          reason,
        });
      }
    } else if (additionalCapital > 0) {
      if (nextType === "CASH") {
        const treasury = input.treasuryId
          ? await db.treasury.findFirst({ where: { id: input.treasuryId, companyId }, select: { id: true, name: true } })
          : await ensureDefaultTreasury(db, companyId);
        if (!treasury) {
          throw Object.assign(new Error("الخزينة المختارة مش تابعة للشركة دي."), { code: "TREASURY_NOT_FOUND" });
        }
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
      } else if (nextType === "OPENING") {
        capitalEntryId = await postOpeningCapitalEntry(db, {
          companyId,
          investorId: input.id,
          investorName: input.current.name,
          amount: additionalCapital,
          reason: input.reason,
        });
      }
    }

    const investor = await db.investor.update({
      where: { id: input.id },
      data: {
        ...input.data,
        ...(typeChanges || additionalCapital !== 0
          ? { capitalContributionType: nextType === "NONE" ? null : nextType }
          : {}),
      },
      include: { company: { select: { id: true, name: true, nameAr: true } } },
    });

    return {
      investor: investor as unknown as UpdatedInvestor["investor"],
      additionalCapital,
      treasuryName,
      receiptNumber,
      contributionType: nextType,
      typeChangedFrom: typeChanges ? currentType : null,
      reversedReceipts,
      capitalEntryId,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}

/**
 * Reverse every capital receipt this investor still has posted, so the type can
 * change without the box keeping money that never came in. Profit payments are
 * left alone: they are not capital.
 */
async function reverseCapitalReceipts(db: AuditTx, input: UpdateInvestorInput, reason: string): Promise<number> {
  const rows = await db.treasuryTransaction.findMany({
    where: { investorId: input.id, status: "POSTED", isDeleted: false, direction: "IN" },
    select: { id: true, amount: true, reversedTransactionId: true, voucherNumber: true },
  });
  const reversedOriginals = new Set(rows.map((row) => row.reversedTransactionId).filter((id): id is string => Boolean(id)));
  const live = rows.filter((row) => !row.reversedTransactionId && !reversedOriginals.has(row.id));
  for (const row of live) {
    await reverseTreasuryTransaction(db, row.id, input.actorId, reason);
  }
  return live.length;
}
