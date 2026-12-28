import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";
import { WORKSHOP_SOURCE_LABEL, WORKSHOP_UNCATEGORIZED } from "@/lib/workshop-daily";
import { postWorkshopMovementEntry } from "@/lib/workshop-ledger";

/**
 * Confirm one workshop movement.
 *
 * Confirming is the moment the money is booked: an incoming movement is
 * workshop revenue on 4101, an outgoing one is workshop expense on 5102 — and an
 * outgoing movement also creates the expense row the expenses screen shows. The
 * claim happens first, so two people pressing confirm at the same time cannot
 * create two expenses, and any failure rolls the claim back with everything else.
 *
 * It lives here so the window can run the same function inside a transaction it
 * throws away and show the accountant what he is about to book.
 */
export type WorkshopConfirmResult = {
  id: string;
  companyId: string;
  status: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  categoryName: string | null;
  bookDate: string | null;
  expenseId: string | null;
  postedToBooks: boolean;
  confirmedByName: string | null;
};

export async function confirmWorkshopMovement(input: {
  id: string;
  actor: { id: string; name?: string | null };
  client?: typeof prisma;
}): Promise<WorkshopConfirmResult> {
  const { id, actor } = input;

  const runOn = async (db: AuditTx): Promise<WorkshopConfirmResult> => {
    const tx = await db.workshopTransaction.findUnique({
      where: { id },
      include: { book: true, category: true },
    });
    if (!tx) {
      throw new AccountingError("الحركة غير موجودة", "WORKSHOP_TX_NOT_FOUND", 404);
    }
    if (tx.status !== "PENDING") {
      throw new AccountingError("هذه الحركة تم التعامل معها من قبل", "ALREADY_HANDLED", 409);
    }
    if (tx.book.status !== "OPEN") {
      throw new AccountingError("اليوم مقفول — لا يمكن التأكيد", "BOOK_CLOSED", 409);
    }

    const claimed = await db.workshopTransaction.updateMany({
      where: { id, status: "PENDING", book: { status: "OPEN" } },
      data: { status: "CONFIRMED", confirmedBy: actor.id, confirmedAt: new Date() },
    });
    if (claimed.count !== 1) {
      throw new AccountingError("هذه الحركة تم التعامل معها من قبل", "ALREADY_HANDLED", 409);
    }

    let expenseId: string | null = null;
    if (tx.direction === "OUT") {
      const category = tx.category && tx.category.companyId === tx.companyId ? tx.category : null;
      const expense = await db.expense.create({
        data: {
          companyId: tx.companyId,
          categoryId: category?.id ?? null,
          category: category?.name ?? WORKSHOP_UNCATEGORIZED,
          description: `[${WORKSHOP_SOURCE_LABEL}] ${tx.reason}`,
          amount: tx.amount,
          paidBy: tx.createdBy,
          date: tx.book.bookDate,
        },
      });
      expenseId = expense.id;
    }

    await postWorkshopMovementEntry(db as never, {
      companyId: tx.companyId,
      movementId: tx.id,
      direction: tx.direction === "IN" ? "IN" : "OUT",
      amount: Number(tx.amount),
      reason: tx.reason,
      date: tx.book.bookDate,
      categoryName: tx.category?.name ?? null,
    });

    const updated = await db.workshopTransaction.update({
      where: { id },
      data: { status: "CONFIRMED", confirmedBy: actor.id, expenseId },
      include: { category: { select: { id: true, name: true } } },
    });

    return {
      id: updated.id,
      companyId: updated.companyId,
      status: updated.status,
      direction: tx.direction === "IN" ? "IN" : "OUT",
      amount: Math.round(Number(tx.amount ?? 0) * 100) / 100,
      reason: tx.reason,
      categoryName: updated.category?.name ?? null,
      bookDate: tx.book.bookDate ? new Date(tx.book.bookDate).toISOString() : null,
      expenseId,
      postedToBooks: tx.direction === "OUT",
      confirmedByName: actor.name ?? null,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
