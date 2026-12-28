import { prisma } from "@/lib/prisma";
import { AccountingError, postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

/**
 * The opening balance a customer brings with him.
 *
 * A customer added mid-life can already owe money. That debt is not a number on
 * a card: it is a receivable. It is written here once — the journal line on 1100
 * against «أرصدة افتتاحية» 3900, the customer's own total, and his ledger row —
 * so the customer screen, the statement and the dashboard all read the same
 * figure. The route used to write the customer columns alone, and a company-scoped
 * reader (who reads the ledger) saw the debt as zero.
 *
 * The card and ledger effect is the same code the opening-balances screen runs for
 * a customer line; only the entry is separate, because that screen posts one entry
 * for the whole company while a new customer needs his own.
 */
export const CUSTOMER_OPENING_REF = "CUSTOMER_OPENING";

export type CustomerOpeningAccounts = {
  receivableAccountId: string;
  equityAccountId: string;
};

/**
 * The two accounts the line needs, resolved once so the window and the save agree
 * on what is missing before anything is written.
 */
export async function resolveCustomerOpeningAccounts(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  companyId: string,
): Promise<CustomerOpeningAccounts> {
  const receivableAccountId = await resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE");
  const equity = await tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } });
  if (!equity) {
    throw new AccountingError(
      "مش هنقدر نسجل الرصيد اللي على العميل لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل حسابات الشركة. ضيفه من دليل الحسابات وبعدها احفظ العميل تاني.",
      "CHART_OF_ACCOUNTS_INCOMPLETE",
      409,
    );
  }
  return { receivableAccountId, equityAccountId: equity.id };
}

/**
 * Put the debt on the customer's card and his ledger row — the same two writes the
 * opening-balances screen makes for a customer line.
 */
export async function applyCustomerOpeningBalance(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  input: { customerId: string; companyId: string; amount: number },
): Promise<{ balanceBefore: number; balanceAfter: number }> {
  const existing = await tx.customerLedger.findUnique({
    where: { customerId_companyId: { customerId: input.customerId, companyId: input.companyId } },
    select: { balance: true },
  });
  const balanceBefore = Number(existing?.balance ?? 0);

  await tx.customer.update({
    where: { id: input.customerId },
    data: {
      totalDebt: { increment: input.amount },
      remainingDebt: { increment: input.amount },
    },
  });
  await tx.customerLedger.upsert({
    where: { customerId_companyId: { customerId: input.customerId, companyId: input.companyId } },
    create: { customerId: input.customerId, companyId: input.companyId, balance: input.amount },
    update: { balance: { increment: input.amount } },
  });

  return { balanceBefore, balanceAfter: Math.round((balanceBefore + input.amount) * 100) / 100 };
}

export type PostedCustomerOpening = {
  entryId: string;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
};

/**
 * Post a new customer's opening balance: one entry, one card, one ledger row.
 * A refusal here is a refusal of the save — the customer is never written with a
 * debt that only one reader can see.
 */
export async function postCustomerOpeningLine(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  input: {
    customerId: string;
    customerName: string;
    companyId: string;
    amount: number;
    date: Date;
  },
): Promise<PostedCustomerOpening> {
  const amount = Math.round(Number(input.amount) * 100) / 100;
  if (amount <= 0) {
    throw new AccountingError("المبلغ لازم يكون أكبر من صفر", "INVALID_AMOUNT", 400);
  }

  const accounts = await resolveCustomerOpeningAccounts(tx, input.companyId);
  const entryId = await postJournalEntry(tx, {
    companyId: input.companyId,
    date: input.date,
    description: `رصيد افتتاحي — ${input.customerName}`,
    referenceType: CUSTOMER_OPENING_REF,
    referenceId: input.customerId,
    lines: [
      { accountId: accounts.receivableAccountId, debit: amount, credit: 0 },
      { accountId: accounts.equityAccountId, debit: 0, credit: amount },
    ],
  });
  const applied = await applyCustomerOpeningBalance(tx, {
    customerId: input.customerId,
    companyId: input.companyId,
    amount,
  });

  return { entryId, amount, balanceBefore: applied.balanceBefore, balanceAfter: applied.balanceAfter };
}
