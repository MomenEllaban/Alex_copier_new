import type { Prisma } from "@/generated/prisma/client";
import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";

/**
 * How an investor's capital reached the company.
 *
 * CASH — the money came in through the treasury: a receipt voucher moves the box
 * and the books post cash against what the company owes the investor.
 *
 * OPENING — the money never sat in the box, because it was spent on the business
 * before the system existed: the books post «أرصدة افتتاحية» against what the
 * company owes the investor, and the treasury is not touched at all. This is the
 * honest recording when nobody can say which asset or expense the money became.
 *
 * NONE — recorded on the card only, with no posting at all. Rows written before
 * this choice existed carry no type and behave this way.
 */
export type ContributionType = "CASH" | "OPENING" | "NONE";

export const CONTRIBUTION_TYPE_LABELS: Record<ContributionType, string> = {
  CASH: "مساهمة نقدية (دخلت الخزينة)",
  OPENING: "مساهمة بدون خزينة (رصيد افتتاحي)",
  NONE: "مسجّلة على الكارت بدون ترحيل",
};

export function contributionTypeOf(value: unknown): ContributionType | null {
  return value === "CASH" || value === "OPENING" || value === "NONE" ? value : null;
}

/** The journal entries an opening contribution posts, and their reversals. */
export const INVESTOR_OPENING_REF = "INVESTOR_CAPITAL_OPENING";
export const INVESTOR_OPENING_REVERSAL_REF = "INVESTOR_CAPITAL_OPENING_REVERSAL";

const OPENING_EQUITY_CODE = "3900";
const INVESTOR_PAYABLE_CODE = "2100";

type Tx = Prisma.TransactionClient;

async function accountByCode(tx: Tx, companyId: string, code: string, label: string): Promise<string> {
  const account = await tx.account.findFirst({
    where: { companyId, code, isActive: true },
    select: { id: true },
  });
  if (account) return account.id;
  throw new AccountingError(
    `مش هنقدر نسجّل المساهمة بدون خزينة لأن دليل حسابات الشركة ناقص (${label}). ضيف الحساب من دليل الحسابات وبعدها سجّل المساهمة تاني.`,
    "CHART_OF_ACCOUNTS_INCOMPLETE",
    409,
  );
}

/**
 * Books an investor contribution that never passed through the treasury:
 * «أرصدة افتتاحية» debited, «مستحق للمستثمرين» credited, and no voucher.
 *
 * The treasury and account 1001 keep the figure they had, which is the whole
 * point: the money was spent on the business long ago, so showing it as cash in
 * the box would overstate the cash for as long as the box exists.
 */
export async function postOpeningCapitalEntry(
  tx: Tx,
  input: {
    companyId: string;
    investorId: string;
    investorName: string;
    amount: number;
    date?: Date;
    reason?: string | null;
  },
): Promise<string | null> {
  const amount = Math.round((Number(input.amount) || 0) * 100) / 100;
  if (amount <= 0) return null;

  const equityId = await accountByCode(tx, input.companyId, OPENING_EQUITY_CODE, "حساب أرصدة افتتاحية (3900)");
  const payableId = await accountByCode(tx, input.companyId, INVESTOR_PAYABLE_CODE, "حساب مستحق للمستثمرين (2100)");

  const reason = input.reason?.trim();
  return postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.date ?? new Date(),
    description: `مساهمة رأس مال بدون خزينة (${input.investorName})${reason ? ` — ${reason}` : ""}`,
    referenceType: INVESTOR_OPENING_REF,
    referenceId: input.investorId,
    lines: [
      { accountId: equityId, debit: amount, credit: 0 },
      { accountId: payableId, debit: 0, credit: amount },
    ],
  });
}
