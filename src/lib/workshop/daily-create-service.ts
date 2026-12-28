import { prisma } from "@/lib/prisma";
import { endOfDay } from "@/lib/workshop-daily";

/**
 * Add a movement to a workshop day.
 *
 * A movement can be booked on a past day: the book of that day is reopened so it
 * can be closed again with the right totals. A new movement starts PENDING —
 * nothing is in the books until someone confirms it.
 *
 * The validation (amount, direction, revenue type, category, date) stays in the
 * route, because the same answers drive the form's own messages; the writes live
 * here so the window can run them inside a transaction it throws away.
 */
export type WorkshopCreateResult = {
  id: string;
  bookId: string;
  bookDate: string;
  direction: string;
  amount: number;
  reason: string;
  revenueType: string | null;
  categoryName: string | null;
  customerName: string | null;
  reopened: boolean;
};

export async function createWorkshopMovement(input: {
  companyId: string;
  actorId: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  revenueType: string | null;
  customerId: string | null;
  categoryId: string | null;
  targetDate: Date;
  client?: typeof prisma;
}): Promise<WorkshopCreateResult> {
  const db = (input.client ?? prisma) as typeof prisma;

  let book = await db.workshopDailyBook.findFirst({
    where: { companyId: input.companyId, bookDate: { gte: input.targetDate, lt: endOfDay(input.targetDate) } },
    orderBy: { createdAt: "desc" },
  });
  let reopened = false;
  if (book && book.status === "CLOSED") {
    book = await db.workshopDailyBook.update({
      where: { id: book.id },
      data: {
        status: "OPEN",
        closedAt: null,
        closedBy: null,
        handoverAmount: null,
        handoverTo: null,
        handoverNote: null,
        actualBalance: null,
        variance: 0,
        varianceType: null,
        varianceNote: null,
      },
    });
    reopened = true;
  }
  if (!book) {
    book = await db.workshopDailyBook.create({
      data: { companyId: input.companyId, bookDate: input.targetDate, openedBy: input.actorId },
    });
  }

  const tx = (await db.workshopTransaction.create({
    data: {
      bookId: book.id,
      companyId: input.companyId,
      direction: input.direction,
      amount: input.amount,
      revenueType: input.revenueType as never,
      customerId: input.customerId,
      categoryId: input.categoryId,
      reason: input.reason,
      createdBy: input.actorId,
    },
    include: {
      category: { select: { id: true, name: true } },
      customer: { select: { id: true, name: true } },
    },
  })) as unknown as {
    id: string;
    bookId: string;
    direction: string;
    amount: unknown;
    reason: string;
    revenueType: string | null;
    category?: { name: string } | null;
    customer?: { name: string } | null;
  };

  return {
    id: tx.id,
    bookId: book.id,
    bookDate: book.bookDate.toISOString(),
    direction: tx.direction,
    amount: Math.round(Number(tx.amount ?? 0) * 100) / 100,
    reason: tx.reason,
    revenueType: tx.revenueType ?? null,
    categoryName: tx.category?.name ?? null,
    customerName: tx.customer?.name ?? null,
    reopened,
  };
}
