import { prisma } from "@/lib/prisma";
import { AccountingError, postJournalEntry } from "@/lib/accounting/journal";

/**
 * The cash a treasury opens with.
 *
 * A new box with money in it is not a number typed onto a card: it is a receipt
 * into that box and a line in the books — cash debited, «أرصدة افتتاحية» 3900
 * credited. The create used to write `currentBalance = openingBalance` with no
 * voucher and no entry, so the box held money the ledger had never heard of, and
 * the drift check on the dashboard read it as a book that needs correcting from
 * the first day.
 */
export const TREASURY_OPENING_REF = "TREASURY_OPENING";

export type OpeningCashAccounts = { cashAccountId: string; equityAccountId: string };

export async function resolveOpeningCashAccounts(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  input: { companyId: string; treasuryId: string },
): Promise<OpeningCashAccounts> {
  const treasury = await tx.treasury.findUnique({
    where: { id: input.treasuryId },
    select: { accountId: true, name: true },
  });
  const cash =
    treasury?.accountId ??
    (
      await tx.account.findFirst({
        where: { companyId: input.companyId, code: "1001", isActive: true },
        select: { id: true },
      })
    )?.id ??
    null;
  if (!cash) {
    throw new AccountingError(
      `مش هنقدر نسجل الرصيد الافتتاحي للخزينة «${treasury?.name ?? ""}» لأنها مش مربوطة بحساب صندوق، ومافيش حساب «1001 صندوق» في دليل حسابات الشركة. اربط الخزينة بحسابها أو ضيف 1001 وبعدها كرر.`,
      "TREASURY_ACCOUNT_MISSING",
      409,
    );
  }
  const equity = await tx.account.findFirst({
    where: { companyId: input.companyId, code: "3900" },
    select: { id: true },
  });
  if (!equity) {
    throw new AccountingError(
      "مش هنقدر نسجل الرصيد الافتتاحي لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل حسابات الشركة. ضيفه وبعدها كرر.",
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }
  return { cashAccountId: cash, equityAccountId: equity.id };
}

/** The entry behind an opening balance: cash in, opening equity out. */
export async function postOpeningCashLine(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  input: { companyId: string; treasuryId: string; treasuryName: string; amount: number; date: Date },
): Promise<{ entryId: string; cashAccountId: string; equityAccountId: string }> {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (amount <= 0) {
    throw new AccountingError("المبلغ لازم يكون أكبر من صفر", "INVALID_AMOUNT", 400);
  }
  const accounts = await resolveOpeningCashAccounts(tx, {
    companyId: input.companyId,
    treasuryId: input.treasuryId,
  });
  const entryId = await postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.date,
    description: `رصيد افتتاحي — ${input.treasuryName}`,
    referenceType: TREASURY_OPENING_REF,
    referenceId: input.treasuryId,
    lines: [
      { accountId: accounts.cashAccountId, debit: amount, credit: 0 },
      { accountId: accounts.equityAccountId, debit: 0, credit: amount },
    ],
  });
  return { entryId, ...accounts };
}
