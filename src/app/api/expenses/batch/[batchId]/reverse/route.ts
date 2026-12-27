import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { claimAudit, auditTransaction } from "@/lib/audit";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { deleteExpenseInTx } from "@/lib/expenses/delete-expense";

/**
 * عكس دفعة مصروفات كوحدة واحدة.
 *
 * A batch is one save: several expenses, each with its own voucher and entry.
 * Reversing it puts every line back the same way the single expense screen does
 * — the voucher's reversal returns the money, the row goes, the reason is
 * logged with the batch reference — and the batch is only reported as reversed
 * when every line went.
 */
async function POST__raw(request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const actor = await requireAction("finance", "delete");
  if (!actor) {
    const authed = await requireAuth();
    return authFailure(authed);
  }
  const { batchId } = await params;
  const body = (await request.json().catch(() => null)) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (!reason) {
    return NextResponse.json(
      { error: "سبب الحذف مطلوب: اكتبه عشان يتسجل في سجل الاعتمادات.", code: "DELETE_REASON_REQUIRED" },
      { status: 400 },
    );
  }

  const rows = await prisma.expense.findMany({
    where: { batchId },
    select: {
      id: true,
      companyId: true,
      description: true,
      category: true,
      amount: true,
      date: true,
      treasuryId: true,
      treasuryTransaction: {
        select: { id: true, status: true, isDeleted: true, reversedTransactionId: true },
      },
    },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) {
    return NextResponse.json(
      { error: "الدفعة المطلوبة غير موجودة. ربما تم حذفها أو تغير مرجعها.", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  // The id comes from the URL, so the company is checked against the actor's own
  // before any money moves.
  if (!rows.every((row) => canActOnCompany(actor as CompanyScopedActor, row.companyId))) {
    return NextResponse.json(
      { error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" },
      { status: 403 },
    );
  }

  claimAudit("Expense");
  const outcomes = await auditTransaction(async (tx) => {
    const results: string[] = [];
    for (const row of rows) {
      results.push(
        await deleteExpenseInTx(tx, {
          expense: {
            id: row.id,
            companyId: row.companyId,
            description: row.description,
            category: row.category,
            amount: Number(row.amount),
            date: row.date,
            treasuryId: row.treasuryId,
            treasuryTransaction: row.treasuryTransaction
              ? {
                  id: row.treasuryTransaction.id,
                  status: row.treasuryTransaction.status,
                  isDeleted: row.treasuryTransaction.isDeleted,
                  reversedTransactionId: row.treasuryTransaction.reversedTransactionId,
                }
              : null,
          },
          actorId: actor.id,
          reason,
          batchId,
        }),
      );
    }
    return results;
  });

  return NextResponse.json({
    reversed: outcomes.length,
    vouchersReversed: outcomes.filter((outcome) => outcome === "REVERSED").length,
    batchId,
  });
}

export const POST = withApiErrors(POST__raw);
