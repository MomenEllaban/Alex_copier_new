import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postJournalEntry, AccountingError } from "@/lib/accounting/journal";
import { OPENING_REF, OPENING_REVERSAL_REF } from "@/lib/accounting/opening-balances-service";

/**
 * Reverse the live opening-balance entry.
 *
 * The mirror entry turns every debit into a credit of the same amount, so the
 * two net to zero and neither is ever edited; then each customer's card, each
 * supplier's ledger, each treasury's opening figure and the shelves this posting
 * created go back where they were.
 *
 * It lives here so the preview can run the same function inside a transaction it
 * throws away.
 */
export interface OpeningReversalResult {
  reversalEntryId: string;
  reversedEntryId: string;
  reversedEntryNumber: string;
  customers: number;
  suppliers: number;
  treasuries: number;
  stockRows: number;
}

export async function reverseOpeningBalances(input: {
  companyId: string;
  client?: typeof prisma;
}): Promise<OpeningReversalResult> {
  const { companyId } = input;

  const runOn = async (tx: AuditTx): Promise<OpeningReversalResult> => {
    const [postedEntries, reversals] = await Promise.all([
      tx.journalEntry.findMany({
        where: { companyId, referenceType: OPENING_REF },
        orderBy: { createdAt: "desc" },
        select: { id: true, entryNumber: true },
      }),
      tx.journalEntry.findMany({
        where: { companyId, referenceType: OPENING_REVERSAL_REF },
        select: { referenceId: true },
      }),
    ]);
    const reversedIds = new Set(reversals.map((entry) => entry.referenceId ?? ""));
    const active = postedEntries.filter((entry) => !reversedIds.has(entry.id));
    if (active.length === 0) {
      throw new AccountingError("مفيش أرصدة افتتاحية قائمة تعكسها. القيد اتعكس قبل كده.", "NOTHING_TO_REVERSE", 409);
    }

    const entryId = active[0].id;
    const [items, lines] = await Promise.all([
      tx.journalEntryItem.findMany({ where: { journalEntryId: entryId } }),
      tx.openingBalanceLine.findMany({ where: { entryId } }),
    ]);
    if (lines.some((line) => line.kind === "STOCK")) {
      throw new AccountingError(
        "لا يمكن عكس القيد تلقائيًا لأنه يحتوي على مخزون افتتاحي والكمية السابقة غير محفوظة. صحّح المخزون من خلال تسوية المخزون أولًا.",
        "OPENING_STOCK_REVERSAL_BLOCKED",
        409,
      );
    }

    const reversalId = await postJournalEntry(tx, {
      companyId,
      date: new Date(),
      description: `عكس أرصدة افتتاحية — قيد ${active[0].entryNumber}`,
      referenceType: OPENING_REVERSAL_REF,
      referenceId: entryId,
      lines: items.map((item) => ({
        accountId: item.accountId,
        debit: Number(item.credit ?? 0),
        credit: Number(item.debit ?? 0),
      })),
    });

    let customers = 0;
    let suppliers = 0;
    let treasuries = 0;
    let stockRows = 0;

    for (const line of lines) {
      const amount = Number(line.amount ?? 0);
      if (line.kind === "CUSTOMER") {
        await tx.customer.update({
          where: { id: line.refId },
          data: { totalDebt: { decrement: amount }, remainingDebt: { decrement: amount } },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: line.refId, companyId } },
          create: { customerId: line.refId, companyId, balance: -amount },
          update: { balance: { decrement: amount } },
        });
        customers += 1;
      } else if (line.kind === "SUPPLIER") {
        await tx.supplierLedger.upsert({
          where: { supplierId_companyId: { supplierId: line.refId, companyId } },
          create: { supplierId: line.refId, companyId, balance: amount },
          update: { balance: { increment: amount } },
        });
        suppliers += 1;
      } else if (line.kind === "TREASURY") {
        const treasury = await tx.treasury.findUnique({
          where: { id: line.refId },
          select: { openingBalance: true, currentBalance: true },
        });
        if (treasury) {
          await tx.treasury.update({
            where: { id: line.refId },
            data: {
              openingBalance: Math.round((Number(treasury.openingBalance ?? 0) - amount) * 100) / 100,
              currentBalance: Math.round((Number(treasury.currentBalance ?? 0) - amount) * 100) / 100,
            },
          });
        }
        treasuries += 1;
      } else if (line.kind === "STOCK" && line.secondRefId) {
        await tx.warehouseInventory.deleteMany({ where: { warehouseId: line.secondRefId, productId: line.refId } });
        stockRows += 1;
      }
    }

    await tx.stockMovement.deleteMany({
      where: { referenceId: companyId, movementType: "OPENING_IN", notes: "رصيد افتتاحي" },
    });

    return {
      reversalEntryId: reversalId,
      reversedEntryId: entryId,
      reversedEntryNumber: active[0].entryNumber,
      customers,
      suppliers,
      treasuries,
      stockRows,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
