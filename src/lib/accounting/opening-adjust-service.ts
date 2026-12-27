import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";
import { OPENING_REF, OPENING_REVERSAL_REF } from "@/lib/accounting/opening-balances-service";

/**
 * Correct one line of a posted opening balance.
 *
 * Before this, the only way to fix a figure typed on the opening-balances
 * screen was to reverse the whole entry and post everything again. So a
 * correction posts a second, small entry for the difference only: the original
 * entry is never edited or deleted, the correction points back at it, and the
 * line it touches moves by the same difference, so the card, the ledger, the
 * trial balance and the treasury all keep reading the same number.
 *
 * It lives here so the window can run the same function inside a transaction it
 * throws away, and show the accountant the difference and the entry before the
 * save writes them.
 */
export const OPENING_ADJUST_REF = "OPENING_BALANCE_ADJUST";

const round2 = (value: number) => Math.round(value * 100) / 100;

export type AdjustKind = "CUSTOMER" | "SUPPLIER" | "TREASURY";

export type OpeningAdjustResult = {
  duplicateRequest?: boolean;
  entryId: string;
  entryNumber: string;
  name: string;
  original: number;
  adjusted: number;
  current: number;
  delta: number;
};

export type AdjustLine = { accountId: string; debit: number; credit: number };

/**
 * Two lines for the difference: the line's own account on the side its sign
 * asks for, and «أرصدة افتتاحية» on the other side. A correction that grew a
 * debt debits the receivable; one that shrank it credits the receivable.
 */
function correctionLines(
  accountId: string,
  equityId: string,
  delta: number,
  naturalDebit: boolean,
): AdjustLine[] {
  const amount = Math.abs(round2(delta));
  if (amount < 0.005) return [];
  const debit = naturalDebit ? delta > 0 : delta < 0;
  return debit
    ? [
        { accountId, debit: amount, credit: 0 },
        { accountId: equityId, debit: 0, credit: amount },
      ]
    : [
        { accountId: equityId, debit: amount, credit: 0 },
        { accountId, debit: 0, credit: amount },
      ];
}

export async function adjustOpeningBalance(input: {
  companyId: string;
  kind: AdjustKind;
  refId: string;
  newAmount: number;
  expectedCurrent: number | null;
  date: Date;
  clientRequestId: string | null;
  client?: typeof prisma;
}): Promise<OpeningAdjustResult> {
  const { companyId, kind, refId, newAmount, expectedCurrent, date, clientRequestId } = input;

  const runOn = async (tx: AuditTx): Promise<OpeningAdjustResult> => {

    // A repeated submit (a double click, a retried request) must not post a
    // second entry: the same attempt id gets the entry the first one made.
    if (clientRequestId) {
      const already = await tx.openingBalanceLine.findFirst({
        where: { companyId, clientRequestId },
        select: { entryId: true },
      });
      if (already) {
        const entry = await tx.journalEntry.findUnique({
          where: { id: already.entryId },
          select: { entryNumber: true },
        });
        return {
          duplicateRequest: true,
          entryId: already.entryId,
          entryNumber: entry?.entryNumber ?? "",
          name: "",
          original: 0,
          adjusted: 0,
          current: newAmount,
          delta: 0,
        };
      }
    }

    // The correction corrects a posting that exists. Without a live opening
    // entry there is nothing to correct, and a fresh posting is the right
    // path, so say that instead of writing a stray entry.
    const [postedEntries, reversedEntries] = await Promise.all([
      tx.journalEntry.findMany({
        where: { companyId, referenceType: OPENING_REF },
        select: { id: true, entryNumber: true },
      }),
      tx.journalEntry.findMany({
        where: { companyId, referenceType: OPENING_REVERSAL_REF },
        select: { referenceId: true },
      }),
    ]);
    const reversedIds = new Set(reversedEntries.map((entry) => entry.referenceId ?? ""));
    const live = postedEntries.filter((entry) => !reversedIds.has(entry.id));
    if (live.length === 0) {
      throw new AccountingError(
        "الشركة دي ملهاش أرصدة افتتاحية مسجّلة، فمفيش سطر يتصحح. سجّل الأرصدة الافتتاحية من الشاشة الأول.",
        "NO_OPENING_ENTRY",
        409,
      );
    }
    const openingEntryIds = live.map((entry) => entry.id);

    // What this line was posted with, and what earlier corrections did to it.
    const [postedLines, adjustedLines] = await Promise.all([
      tx.openingBalanceLine.findMany({
        where: { companyId, kind, refId, entryId: { in: openingEntryIds } },
        select: { amount: true },
      }),
      tx.openingBalanceLine.findMany({
        where: { companyId, kind, refId, entryId: { notIn: openingEntryIds } },
        select: { amount: true },
      }),
    ]);
    const original = round2(postedLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0));
    const adjusted = round2(adjustedLines.reduce((sum, line) => sum + Number(line.amount ?? 0), 0));

    const equity = await tx.account.findFirst({
      where: { companyId, code: "3900" },
      select: { id: true },
    });
    if (!equity) {
      throw new AccountingError(
        "مش هنقدر نسجل التصحيح لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل الشركة. ضيفه وبعدها كرر.",
        "CHART_OF_ACCOUNTS_INCOMPLETE",
        409,
      );
    }

    let name = "";
    let current = 0;
    let delta = 0;
    let lines: AdjustLine[] = [];

    if (kind === "CUSTOMER") {
      const customer = await tx.customer.findFirst({
        where: { id: refId },
        select: { id: true, name: true, totalDebt: true, remainingDebt: true },
      });
      if (!customer) {
        throw new AccountingError("العميل ده مش موجود.", "CUSTOMER_NOT_FOUND", 404);
      }
      const ledger = await tx.customerLedger.findUnique({
        where: { customerId_companyId: { customerId: refId, companyId } },
        select: { balance: true },
      });
      name = customer.name;
      current = round2(Number(ledger?.balance ?? 0));
      delta = round2(newAmount - current);
      if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
        throw new AccountingError(
          `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
          "STALE_BALANCE",
          409,
        );
      }

      if (Math.abs(delta) < 0.005) {
        throw new AccountingError(
          "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
          "NO_DIFFERENCE",
          409,
        );
      }
      const receivable = await resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE");
      lines = correctionLines(receivable, equity.id, delta, true);

      await tx.customerLedger.upsert({
        where: { customerId_companyId: { customerId: refId, companyId } },
        create: { customerId: refId, companyId, balance: newAmount },
        update: { balance: { increment: delta } },
      });
      // The card carries the same debt the ledger does, so the customers
      // screen cannot disagree with account 1100 after a correction.
      await tx.customer.update({
        where: { id: refId },
        data: {
          totalDebt: { increment: delta },
          remainingDebt: { increment: delta },
        },
      });
    } else if (kind === "SUPPLIER") {
      const supplier = await tx.supplier.findFirst({
        where: { id: refId, companyId },
        select: { id: true, name: true },
      });
      if (!supplier) {
        throw new AccountingError("المورد ده مش موجود في الشركة دي.", "SUPPLIER_NOT_FOUND", 404);
      }
      const ledger = await tx.supplierLedger.findUnique({
        where: { supplierId_companyId: { supplierId: refId, companyId } },
        select: { balance: true },
      });
      // A supplier ledger carries a credit as a negative balance; the screen
      // and the accountant speak in the positive payable.
      name = supplier.name;
      current = round2(-Number(ledger?.balance ?? 0));
      delta = round2(newAmount - current);
      if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
        throw new AccountingError(
          `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
          "STALE_BALANCE",
          409,
        );
      }

      if (Math.abs(delta) < 0.005) {
        throw new AccountingError(
          "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
          "NO_DIFFERENCE",
          409,
        );
      }
      const payable = await resolveAccountId(tx, companyId, "SUPPLIER_PAYABLE");
      lines = correctionLines(payable, equity.id, delta, false);

      await tx.supplierLedger.upsert({
        where: { supplierId_companyId: { supplierId: refId, companyId } },
        create: { supplierId: refId, companyId, balance: -newAmount },
        update: { balance: { increment: -delta } },
      });
    } else {
      const treasury = await tx.treasury.findFirst({
        where: { id: refId, companyId },
        select: { id: true, name: true, currentBalance: true },
      });
      if (!treasury) {
        throw new AccountingError("الخزينة دي مش موجودة في الشركة.", "TREASURY_NOT_FOUND", 404);
      }
      name = treasury.name;
      current = round2(Number(treasury.currentBalance ?? 0));
      delta = round2(newAmount - current);
      if (expectedCurrent !== null && Number.isFinite(expectedCurrent) && Math.abs(expectedCurrent - current) >= 0.005) {
        throw new AccountingError(
          `الرصيد اتغيّر من ${expectedCurrent} لـ${current} بعد ما فتحت الشاشة — حد تاني صحّح السطر. راجع الرقم الجديد وبعدها صحّح.`,
          "STALE_BALANCE",
          409,
        );
      }

      if (Math.abs(delta) < 0.005) {
        throw new AccountingError(
          "الرصيد الصحيح زي المسجّل بالظبط — مفيش فرق يتسجل.",
          "NO_DIFFERENCE",
          409,
        );
      }
      const cash = await resolveAccountId(tx, companyId, "CASH");
      lines = correctionLines(cash, equity.id, delta, true);

      // A till that has already paid or received keeps its vouchers; the
      // correction moves the balance they sit on, it does not rewrite them.
      await tx.treasury.update({
        where: { id: refId },
        data: { currentBalance: { increment: delta } },
      });
    }

    if (lines.length === 0) {
      throw new AccountingError("مفيش فرق يتسجل.", "NO_DIFFERENCE", 409);
    }

    const entryId = await postJournalEntry(tx, {
      companyId,
      date,
      description: `تصحيح رصيد افتتاحي — ${name}`,
      referenceType: OPENING_ADJUST_REF,
      referenceId: live[0].id,
      lines,
    });

    // The correction is stored as a line against its own entry, so the screen
    // can show «الأصلي · التصحيحات · الحالي» and a later reversal of the
    // original still knows exactly what was changed afterwards.
    await tx.openingBalanceLine.create({
      data: {
        companyId,
        entryId,
        kind,
        refId,
        amount: delta,
        ...(clientRequestId ? { clientRequestId } : {}),
      },
    });

    const entry = await tx.journalEntry.findUnique({
      where: { id: entryId },
      select: { entryNumber: true },
    });

    return {
      entryId,
      entryNumber: entry?.entryNumber ?? "",
      name,
      original,
      adjusted: round2(adjusted + delta),
      current: newAmount,
      delta,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}

