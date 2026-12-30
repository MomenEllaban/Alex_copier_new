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

const OPENING_HOLDING_CODE = "1950";
const OPENING_HOLDING_NAME = "مساهمات مستثمرين بدون خزينة";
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
 * «مساهمات مستثمرين بدون خزينة» — created on first use when a company's chart
 * does not have it yet, the way «إيرادات أخرى» is.
 *
 * It is part of the standard chart, so a new company gets it; an older company
 * gets it the first time a contribution without a treasury posts, which is
 * better than refusing the save and sending the accountant to build an account
 * the feature needs.
 */
async function ensureOpeningHoldingAccount(tx: Tx, companyId: string): Promise<string> {
  const existing = await tx.account.findFirst({
    where: { companyId, code: OPENING_HOLDING_CODE, isActive: true },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await tx.account.create({
    data: {
      companyId,
      code: OPENING_HOLDING_CODE,
      name: OPENING_HOLDING_NAME,
      accountType: "ASSET",
      isActive: true,
    },
    select: { id: true },
  });
  return created.id;
}

/**
 * Books an investor contribution that never passed through the treasury:
 * «مساهمات مستثمرين بدون خزينة» debited, «مستحق للمستثمرين» credited, and no
 * voucher.
 *
 * The treasury and account 1001 keep the figure they had, which is the whole
 * point: the money was spent on the business long ago, so showing it as cash in
 * the box would overstate the cash for as long as the box exists. The debit side
 * is its own account, not «أرصدة افتتاحية», so the reader sees the money by name
 * and the equity opening balance keeps its normal credit side.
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

  const holdingId = await ensureOpeningHoldingAccount(tx, input.companyId);
  const payableId = await accountByCode(tx, input.companyId, INVESTOR_PAYABLE_CODE, "حساب مستحق للمستثمرين (2100)");

  const reason = input.reason?.trim();
  return postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.date ?? new Date(),
    description: `مساهمة رأس مال بدون خزينة (${input.investorName})${reason ? ` — ${reason}` : ""}`,
    referenceType: INVESTOR_OPENING_REF,
    referenceId: input.investorId,
    lines: [
      { accountId: holdingId, debit: amount, credit: 0 },
      { accountId: payableId, debit: 0, credit: amount },
    ],
  });
}
