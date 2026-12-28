import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Reject a pending workshop movement.
 *
 * A rejected movement never reaches the books: it keeps its row and its reason,
 * and the day's cashbox stops counting it. Nothing is posted and nothing is
 * deleted, which is the difference between refusing a movement and cancelling
 * one that was already confirmed.
 *
 * It lives here so the window can run the same rejection inside a transaction it
 * throws away.
 */
export type WorkshopRejectResult = {
  id: string;
  status: string;
  direction: string;
  amount: number;
  reason: string;
  rejectReason: string;
  categoryName: string | null;
  bookDate: string | null;
};

export async function rejectWorkshopMovement(input: {
  id: string;
  rejectReason: string;
  actor: { id: string };
  client?: typeof prisma;
}): Promise<WorkshopRejectResult> {
  const { id, actor } = input;
  const rejectReason = String(input.rejectReason ?? "").trim();
  if (!rejectReason) {
    throw new AccountingError("سبب الرفض مطلوب", "REJECT_REASON_REQUIRED", 400);
  }

  const runOn = async (db: AuditTx): Promise<WorkshopRejectResult> => {
    const tx = await db.workshopTransaction.findUnique({ where: { id }, include: { book: true } });
    if (!tx) throw new AccountingError("الحركة غير موجودة", "WORKSHOP_TX_NOT_FOUND", 404);
    if (tx.status !== "PENDING") {
      throw new AccountingError("هذه الحركة تم التعامل معها من قبل", "ALREADY_HANDLED", 409);
    }
    if (tx.book.status !== "OPEN") {
      throw new AccountingError("اليوم مقفول — لا يمكن الرفض", "BOOK_CLOSED", 409);
    }

    const updated = await db.workshopTransaction.update({
      where: { id },
      data: { status: "REJECTED", confirmedBy: actor.id, confirmedAt: new Date(), rejectReason },
      include: { category: { select: { id: true, name: true } } },
    });

    return {
      id: updated.id,
      status: updated.status,
      direction: tx.direction,
      amount: Math.round(Number(tx.amount ?? 0) * 100) / 100,
      reason: tx.reason,
      rejectReason,
      categoryName: updated.category?.name ?? null,
      bookDate: tx.book.bookDate ? new Date(tx.book.bookDate).toISOString() : null,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
