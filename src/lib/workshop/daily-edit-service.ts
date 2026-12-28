import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Edit a pending workshop movement.
 *
 * Only a pending movement in an open day can be edited, and the write is guarded
 * by the same conditions the route checked, so a concurrent confirm or reject
 * cannot be overwritten between the read and the update. Nothing is posted here:
 * the entry is still written at confirmation, from the values this edit leaves.
 *
 * It lives here so the window can run the same edit inside a transaction it
 * throws away.
 */
export type WorkshopEditResult = {
  id: string;
  direction: string;
  amount: number;
  reason: string;
  revenueType: string | null;
  categoryName: string | null;
  status: string;
};

export async function editWorkshopMovement(input: {
  id: string;
  direction: "IN" | "OUT";
  amount: number;
  reason: string;
  revenueType: string | null;
  customerId: string | null;
  categoryId: string | null;
  client?: typeof prisma;
}): Promise<WorkshopEditResult> {
  const runOn = async (db: AuditTx): Promise<WorkshopEditResult> => {
    const changed = await db.workshopTransaction.updateMany({
      where: { id: input.id, status: "PENDING", book: { status: "OPEN" } },
      data: {
        direction: input.direction,
        amount: input.amount,
        revenueType: input.revenueType as never,
        customerId: input.customerId,
        categoryId: input.categoryId,
        reason: input.reason,
      },
    });
    if (changed.count !== 1) {
      throw new AccountingError("لا يمكن تعديل أو حذف حركة تم التعامل معها", "ALREADY_HANDLED", 409);
    }
    const updated = (await db.workshopTransaction.findUnique({
      where: { id: input.id },
      include: { category: { select: { id: true, name: true } } },
    })) as unknown as {
      id: string;
      direction: string;
      amount: unknown;
      reason: string;
      revenueType: string | null;
      status: string;
      category?: { name: string } | null;
    } | null;
    if (!updated) {
      throw new AccountingError("الحركة غير موجودة", "WORKSHOP_TX_NOT_FOUND", 404);
    }
    return {
      id: updated.id,
      direction: updated.direction,
      amount: Math.round(Number(updated.amount ?? 0) * 100) / 100,
      reason: updated.reason,
      revenueType: updated.revenueType ?? null,
      categoryName: updated.category?.name ?? null,
      status: updated.status,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
