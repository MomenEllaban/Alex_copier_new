import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { formatNumberAr } from "@/lib/format-number";
import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";

/**
 * A manual adjustment entry.
 *
 * Some things have no document behind them: a reclass, a cleanup, an auditor's
 * adjustment. The accountant books it here — balanced, with a reason, and in the
 * change log — and the entry is then as permanent as any other: a mistake is
 * corrected by a second manual entry, never by editing or deleting this one.
 *
 * It lives here so the window can run the same save inside a transaction it throws
 * away and show the balanced entry before it is written.
 */
export type ManualEntryLine = { accountId: string; debit: number; credit: number };

export type ManualEntryResult = {
  entryId: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  companyName: string;
  totalDebit: number;
  totalCredit: number;
  lines: { accountId: string; code: string; name: string; debit: number; credit: number }[];
};

export async function postManualEntry(input: {
  companyId: string;
  actorId: string;
  date: Date;
  reason: string;
  lines: ManualEntryLine[];
  client?: typeof prisma;
}): Promise<ManualEntryResult> {
  const runOn = async (db: AuditTx): Promise<ManualEntryResult> => {
    const company = await db.company.findUnique({ where: { id: input.companyId }, select: { id: true, name: true } });
    if (!company) throw new AccountingError("الشركة غير موجودة", "COMPANY_NOT_FOUND", 404);

    const ids = Array.from(new Set(input.lines.map((line) => line.accountId)));
    const accounts = await db.account.findMany({
      where: { id: { in: ids }, companyId: input.companyId },
      select: { id: true, code: true, name: true },
    });
    if (accounts.length !== ids.length) {
      throw new AccountingError("فيه حساب مش تابع للشركة المختارة", "ACCOUNT_COMPANY_MISMATCH", 400);
    }

    const totalDebit = Math.round(input.lines.reduce((sum, line) => sum + line.debit, 0) * 100) / 100;
    const totalCredit = Math.round(input.lines.reduce((sum, line) => sum + line.credit, 0) * 100) / 100;

    const entryId = await postJournalEntry(db as never, {
      companyId: input.companyId,
      date: input.date,
      description: `قيد تسوية يدوي — ${input.reason}`,
      referenceType: "MANUAL",
      lines: input.lines.map((line) => ({
        accountId: line.accountId,
        debit: line.debit,
        credit: line.credit,
      })),
    });

    const entry = await db.journalEntry.findUnique({
      where: { id: entryId },
      select: { id: true, entryNumber: true, date: true, description: true },
    });

    await db.approvalLog.create({
      data: {
        userId: input.actorId,
        action: "MANUAL_JOURNAL_ENTRY",
        entityType: "JournalEntry",
        entityId: entryId,
        notes: `قيد تسوية يدوي بمبلغ ${formatNumberAr(totalDebit)} — ${input.reason}`,
      },
    });

    const byId = new Map(accounts.map((account) => [account.id, account]));
    return {
      entryId,
      entryNumber: entry?.entryNumber ?? "",
      entryDate: (entry?.date ?? input.date).toISOString(),
      description: entry?.description ?? `قيد تسوية يدوي — ${input.reason}`,
      companyName: company.name,
      totalDebit,
      totalCredit,
      lines: input.lines.map((line) => {
        const account = byId.get(line.accountId);
        return {
          accountId: line.accountId,
          code: account?.code ?? "",
          name: account?.name ?? "",
          debit: line.debit,
          credit: line.credit,
        };
      }),
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
