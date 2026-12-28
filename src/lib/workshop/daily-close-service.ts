import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postTreasuryTransaction } from "@/lib/treasury";
import { postWorkshopHandoverEntry } from "@/lib/workshop-ledger";
import { resolveAccountId, AccountingError } from "@/lib/accounting/journal";

/**
 * Close a workshop day and hand its cash over.
 *
 * The day's book is written with the balances and the variance, and the cash that
 * is left leaves the workshop for a real treasury: a receipt voucher in that
 * treasury, tied to the day, plus the plain transfer entry Dr treasury cash / Cr
 * workshop cash. The voucher itself posts no revenue — the income and expense were
 * booked when each movement was confirmed.
 *
 * It lives here so the window can run the same close inside a transaction it
 * throws away.
 */
export type WorkshopCloseResult = {
  bookId: string;
  bookDate: string | null;
  status: string;
  bookBalance: number;
  actualBalance: number;
  variance: number;
  varianceType: string;
  handoverTo: string;
  receivingTreasuryId: string | null;
  receivingTreasuryName: string | null;
};

export async function closeWorkshopDay(input: {
  companyId: string;
  actorId: string;
  bookId: string;
  bookDate: Date | null;
  bookBalance: number;
  actualBalance: number;
  variance: number;
  varianceType: string;
  varianceNote: string;
  handoverTo: string;
  handoverNote: string;
  handoverTreasuryId: string;
  client?: typeof prisma;
}): Promise<WorkshopCloseResult> {
  const runOn = async (tx: AuditTx): Promise<WorkshopCloseResult> => {
    let receivingTreasuryId: string | null = null;
    let receivingTreasuryName: string | null = null;
    const bookDateValue = input.bookDate ? new Date(input.bookDate) : null;
    const bookDateLabel =
      bookDateValue && !Number.isNaN(bookDateValue.getTime()) ? bookDateValue.toISOString().slice(0, 10) : "";

    if (input.bookBalance > 0) {
      const receiving = input.handoverTreasuryId
        ? await tx.treasury.findUnique({
            where: { id: input.handoverTreasuryId },
            select: { id: true, companyId: true, name: true },
          })
        : await tx.treasury.findFirst({
            where: { companyId: input.companyId },
            orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
            select: { id: true, companyId: true, name: true },
          });
      if (!receiving) {
        throw new AccountingError(
          "مفيش خزينة تستلم التسليم في شركة الورشة. اعمل خزينة الأول.",
          "HANDOVER_TREASURY_NOT_FOUND",
          409,
        );
      }
      receivingTreasuryId = receiving.id;
      receivingTreasuryName = receiving.name;
      const handoverDescription = `تسليم خزنة الورشة${bookDateLabel ? ` — ${bookDateLabel}` : ""} — إلى ${input.handoverTo}`;
      await postTreasuryTransaction(tx, {
        companyId: input.companyId,
        treasuryId: receiving.id,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: input.bookBalance,
        transactionDate: new Date(),
        description: handoverDescription,
        partyType: "WORKSHOP",
        workshopBookId: input.bookId,
        createdBy: input.actorId,
        accounting: "skip",
      });
      const cashAccountId = await resolveAccountId(tx as never, input.companyId, "CASH");
      await postWorkshopHandoverEntry(tx as never, {
        companyId: input.companyId,
        bookId: input.bookId,
        amount: input.bookBalance,
        description: handoverDescription,
        date: new Date(),
        cashAccountId,
      });
    }

    const closed = await tx.workshopDailyBook.update({
      where: { id: input.bookId },
      data: {
        status: "CLOSED",
        closedBy: input.actorId,
        closedAt: new Date(),
        bookBalance: input.bookBalance,
        actualBalance: input.actualBalance,
        variance: input.variance,
        varianceType: input.varianceType as never,
        varianceNote: input.varianceType === "MATCH" ? null : input.varianceNote,
        handoverAmount: input.bookBalance,
        handoverTo: input.handoverTo,
        handoverNote: input.handoverNote || null,
      },
    });

    return {
      bookId: closed.id,
      bookDate: closed.bookDate ? new Date(closed.bookDate).toISOString() : null,
      status: closed.status,
      bookBalance: input.bookBalance,
      actualBalance: input.actualBalance,
      variance: input.variance,
      varianceType: input.varianceType,
      handoverTo: input.handoverTo,
      receivingTreasuryId,
      receivingTreasuryName,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
