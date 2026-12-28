import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";
import { oppositeDirection } from "@/lib/workshop-daily";
import { reverseWorkshopMovementEntry } from "@/lib/workshop-ledger";

/**
 * Cancel a confirmed workshop movement without erasing it.
 *
 * The original row stays exactly as it was, and a second row of the opposite
 * direction, same amount and same category cancels it, carrying the reason the
 * accountant typed. The expense the confirmation created goes with it, and the
 * entry is undone by crediting back the account that was debited — never by
 * posting the cancelling row as if it were a fresh movement.
 *
 * It lives here so the window can run the same cancellation inside a transaction
 * it throws away.
 */
export type WorkshopReverseResult = {
  id: string;
  companyId: string;
  direction: string;
  amount: number;
  reason: string;
  categoryName: string | null;
  reversedTransactionId: string;
  originalReason: string;
  originalDirection: string;
  deletedExpense: boolean;
};

export async function reverseWorkshopMovement(input: {
  id: string;
  reason: string;
  actor: { id: string; name?: string | null };
  client?: typeof prisma;
}): Promise<WorkshopReverseResult> {
  const { id, reason, actor } = input;
  const trimmed = String(reason ?? "").trim();
  if (!trimmed) {
    throw new AccountingError("سبب عكس الحركة مطلوب", "REASON_REQUIRED", 400);
  }

  const runOn = async (db: AuditTx): Promise<WorkshopReverseResult> => {
    const tx = await db.workshopTransaction.findUnique({
      where: { id },
      include: { book: true, category: true },
    });
    if (!tx) throw new AccountingError("الحركة غير موجودة", "WORKSHOP_TX_NOT_FOUND", 404);
    if (tx.status !== "CONFIRMED") {
      throw new AccountingError("الحركة المؤكدة فقط هي اللي تتلغي", "NOT_CONFIRMED", 409);
    }
    if (tx.book.status !== "OPEN") {
      throw new AccountingError("اليوم مقفول — لا يمكن العكس", "BOOK_CLOSED", 409);
    }
    const already = await db.workshopTransaction.findFirst({
      where: { reversesTransactionId: id },
      select: { id: true },
    });
    if (already) throw new AccountingError("الحركة دي اتلغت قبل كده", "ALREADY_REVERSED", 409);

    const deletedExpense = tx.direction === "OUT" && Boolean(tx.expenseId);
    if (deletedExpense && tx.expenseId) {
      await db.expense.deleteMany({ where: { id: tx.expenseId } });
    }

    const reversal = await db.workshopTransaction.create({
      data: {
        bookId: tx.bookId,
        companyId: tx.companyId,
        direction: oppositeDirection(tx.direction),
        amount: tx.amount,
        categoryId: tx.categoryId,
        reason: `عكس حركة — ${trimmed}`,
        revenueType: tx.revenueType,
        customerId: tx.customerId,
        status: "CONFIRMED",
        createdBy: actor.id,
        confirmedBy: actor.id,
        confirmedAt: new Date(),
        reversesTransactionId: tx.id,
      },
      include: { category: { select: { id: true, name: true } } },
    });

    await reverseWorkshopMovementEntry(db as never, {
      companyId: tx.companyId,
      movementId: tx.id,
      reason: reversal.reason,
    });

    await db.approvalLog.create({
      data: {
        userId: actor.id,
        action: "REVERSE_WORKSHOP_TX",
        entityType: "WorkshopTransaction",
        entityId: tx.id,
        notes: trimmed,
      },
    });

    return {
      id: reversal.id,
      companyId: reversal.companyId,
      direction: reversal.direction,
      amount: Math.round(Number(reversal.amount ?? 0) * 100) / 100,
      reason: reversal.reason,
      categoryName: reversal.category?.name ?? null,
      reversedTransactionId: tx.id,
      originalReason: tx.reason,
      originalDirection: tx.direction,
      deletedExpense,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
