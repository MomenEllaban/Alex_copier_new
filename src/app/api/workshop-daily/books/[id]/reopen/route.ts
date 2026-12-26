import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { auditTransaction, claimAudit, recordAudit } from "@/lib/audit";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { getWorkshopCompany } from "@/lib/workshop-daily";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

/**
 * Reopen a closed workshop day (T4).
 *
 * A closed day refused every reversal, so a movement booked by mistake stayed in
 * the books and in a treasury voucher with no way to correct it from the screen.
 * Reopening puts the day back to OPEN with a written reason, records who did it
 * and why, and the reversal then posts its own entry as usual. Nothing is
 * deleted: the close, the reopening and the reversal all stay in the history.
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(...FINANCE_ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "إعادة فتح اليوم للمحاسب أو المدير فقط", code: "REOPEN_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }

    const { id } = await params;
    const body = await request.json().catch(() => ({} as { reason?: unknown }));
    const reason = String((body as { reason?: unknown }).reason ?? "").trim();
    if (reason.length < 3) {
      return NextResponse.json(
        {
          error: "اكتب سبب إعادة فتح اليوم الأول (٣ حروف على الأقل) — السبب بيتحفظ في سجل التغييرات.",
          code: "REASON_REQUIRED",
          fieldErrors: { reason: "السبب مطلوب" },
        },
        { status: 400 },
      );
    }

    const company = await getWorkshopCompany();
    if (!company) {
      return NextResponse.json({ error: "شركة القطاعي غير موجودة", code: "WORKSHOP_COMPANY_NOT_FOUND" }, { status: 500 });
    }

    return await auditTransaction(async (db) => {
      const book = await db.workshopDailyBook.findFirst({
        where: { id, companyId: company.id },
        select: { id: true, status: true, bookDate: true, closedBy: true, closedAt: true, handoverAmount: true },
      });
      if (!book) {
        return NextResponse.json({ error: "اليوم غير موجود", code: "BOOK_NOT_FOUND" }, { status: 404 });
      }
      if (book.status === "OPEN") {
        return NextResponse.json({ error: "اليوم مفتوح بالفعل — مفيش حاجة تتفتح.", code: "BOOK_ALREADY_OPEN" }, { status: 409 });
      }

      await db.workshopDailyBook.update({
        where: { id },
        data: { status: "OPEN", closedBy: null, closedAt: null },
      });

      claimAudit("WorkshopDailyBook");
      await recordAudit(db, {
        entity: "WorkshopDailyBook",
        entityId: id,
        action: "UPDATE",
        before: book,
        after: { status: "OPEN", reason, reopenedBy: actor.id },
      });

      return NextResponse.json({
        ok: true,
        id,
        message: "اليوم رجع مفتوح. تقدر تعكس الحركة الغلط، والقيد العكسي هيتسجل بسببه.",
      });
    });
  } catch (error) {
    console.error("POST /api/workshop-daily/books/[id]/reopen failed", error);
    return NextResponse.json({ error: "تعذر فتح اليوم. اليوم ما زال مقفولاً — أعد المحاولة.", code: "REOPEN_FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
