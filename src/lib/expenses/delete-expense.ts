import { recordAudit } from "@/lib/audit";
import { reverseTreasuryTransaction } from "@/lib/treasury";
import type { PrismaTx } from "@/lib/treasury";

/**
 * حذف مصروف واحد: عكس سنده وقيده، وحذف الصف، وتسجيل السبب.
 *
 * The single expense screen and a whole «مصروف» batch both remove expenses, and
 * they must do it the same way — the voucher's reversal is what puts the money
 * back, and the log is what says why. One definition, two callers.
 */
export type ExpenseToDelete = {
  id: string;
  companyId: string;
  description: string;
  category: string;
  amount: number;
  date: Date | string;
  treasuryId: string | null;
  treasuryTransaction: {
    id: string;
    status: string;
    isDeleted: boolean;
    reversedTransactionId: string | null;
  } | null;
};

export async function deleteExpenseInTx(
  tx: PrismaTx,
  input: { expense: ExpenseToDelete; actorId: string; reason: string; batchId?: string | null },
): Promise<"REVERSED" | "RETIRED" | "ALREADY"> {
  const { expense } = input;
  const voucher = expense.treasuryTransaction;

  // Logged first: the branches below return early, and a delete that leaves no
  // trace in the approvals log is a delete nobody can account for.
  await recordAudit(tx, {
    entity: "Expense",
    entityId: expense.id,
    action: "DELETE",
    before: {
      description: expense.description,
      category: expense.category,
      amount: expense.amount,
      date: expense.date,
      treasuryId: expense.treasuryId,
      batchId: input.batchId ?? null,
      voucher: voucher
        ? { id: voucher.id, reversed: Boolean(voucher.reversedTransactionId), softDeleted: voucher.isDeleted }
        : null,
      deleteReason: input.reason || null,
    },
  });

  if (voucher && !voucher.isDeleted && !voucher.reversedTransactionId) {
    if (voucher.status === "POSTED") {
      // Reversing the voucher also removes the expense it belonged to, so the
      // cash refund and the row deletion stay atomic. The reversal entry carries
      // the reason the person wrote, not a generic one.
      await reverseTreasuryTransaction(tx, voucher.id, input.actorId, input.reason || "حذف المصروف");
      return "REVERSED";
    }
    // A live voucher that never posted has not moved money yet. It used to be
    // left behind here, which is how the expense disappeared and the voucher
    // stayed on the treasury screen. Retire it with the expense.
    await tx.treasuryTransaction.update({
      where: { id: voucher.id },
      data: { isDeleted: true, expenseId: null },
    });
    await tx.expense.deleteMany({ where: { id: expense.id } });
    return "RETIRED";
  }
  if (voucher) {
    // Already deleted, or already a reversal: the money is back already, only
    // the link is left to clear.
    await tx.treasuryTransaction.update({ where: { id: voucher.id }, data: { expenseId: null } });
  }
  await tx.expense.deleteMany({ where: { id: expense.id } });
  return "ALREADY";
}
