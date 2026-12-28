import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requireAction } from "@/lib/auth-helpers";
import { calcTotals, getWorkshopCompany, startOfDay } from "@/lib/workshop-daily";
import { postTreasuryTransaction } from "@/lib/treasury";
import { postWorkshopHandoverEntry } from "@/lib/workshop-ledger";
import { AccountingError, resolveAccountId } from "@/lib/accounting/journal";
import { closeWorkshopDay } from "@/lib/workshop/daily-close-service";
import { previewDailyClose } from "@/lib/workshop/preview-daily-close";

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("workshopDaily", "close");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const actorId = (actor as { id?: string }).id ?? "";

    const company = await getWorkshopCompany();
    if (!company) {
      return NextResponse.json({ error: "شركة القطاعي غير موجودة", code: "WORKSHOP_COMPANY_NOT_FOUND" }, { status: 500 });
    }

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const handoverTo = typeof body.handoverTo === "string" ? body.handoverTo.trim() : "";
    const handoverNote = typeof body.handoverNote === "string" ? body.handoverNote.trim() : "";
    const bookId = typeof body.bookId === "string" ? body.bookId.trim() : "";

    // A day can be closed from the day list, so the book to close is named
    // explicitly. Without it the open day of today is closed.
    const book = bookId
      ? await prisma.workshopDailyBook.findFirst({
          where: { id: bookId, companyId: company.id, status: "OPEN" },
          include: { transactions: true },
        })
      : await prisma.workshopDailyBook.findFirst({
          where: { companyId: company.id, status: "OPEN", bookDate: { lte: startOfDay(new Date()) } },
          include: { transactions: true },
          orderBy: { bookDate: "desc" },
        });
    if (!book) {
      return NextResponse.json({ error: "لا يوجد يوم مفتوح", code: "NO_OPEN_DAY" }, { status: 404 });
    }

    const pending = book.transactions.filter((t) => t.status === "PENDING");
    if (pending.length > 0) {
      return NextResponse.json(
        { error: `يوجد ${pending.length} حركات معلقة — أكّدها أو ارفضها أولاً`, code: "PENDING_EXIST", pendingCount: pending.length },
        { status: 409 },
      );
    }

    if (!handoverTo) {
      return NextResponse.json({ error: "جهة التسليم مطلوبة", code: "HANDOVER_TO_REQUIRED" }, { status: 400 });
    }

    // ═══════════════════════════════════════════════════════════════
    // PHASE 11c - تقفيل الخزنة اليومي مع الجرد الفعلي والمسوِّغ الإجباري
    //  • bookBalance  = رصيد الدفاتر (مجموع وارد - صادر بعد التأكيدات)
    //  • actualBalance= الرصيد الفعلي (جرد أمين الخزنة)
    //  • variance     = actualBalance - bookBalance (عجز سالب / زيادة موجب)
    //  • عند وجود عجز أو زيادة يجب إرفاق مسوِّغ إجباري (varianceNote)
    //                              (عجز مطابق العدد 0 = لا مسوِّغ مطلوب)
    // ═══════════════════════════════════════════════════════════════
    const totals = calcTotals(book.transactions);
    const bookBalance = totals.remaining;
    const rawActual = Number(body.actualBalance);
    const actualBalance = Number.isFinite(rawActual) ? rawActual : bookBalance; // افتراض التطابق إن لم يُرسل جرد
    const variance = Math.round((actualBalance - bookBalance) * 100) / 100;
    const varianceType =
      Math.abs(variance) < 0.005 ? "MATCH" : variance > 0 ? "SURPLUS" : "DEFICIT";
    const varianceNoteRaw = typeof body.varianceNote === "string" ? body.varianceNote.trim() : "";
    if (varianceType !== "MATCH" && !varianceNoteRaw) {
      return NextResponse.json(
        { error: "عند وجود عجز أو زيادة يجب توضيح المسوِّغ/سبب الفرق", code: "VARIANCE_NOTE_REQUIRED" },
        { status: 400 },
      );
    }

    // المبلغ المسلّم لازم يظهر في خزنة فعلية: الإقفال كان بيكتب رقم التسليم على
    // الدفتر وبس، فالفلوس تختفي من خزنة الورشة وما تدخلش أي خزينة (مقاس: 60 ج.م
    // على دفتر 21/12 راحوا بلا سند ولا قيد). هنا الإقفال بيرحّل سند استلام في
    // الخزينة المستلمة مربوط باليوم، والقيد بيطلع مع السند نفسه.
    const handoverTreasuryId = typeof body.handoverTreasuryId === "string" ? body.handoverTreasuryId.trim() : "";
    const bookDateValue = book.bookDate ? new Date(book.bookDate) : null;
    const bookDateLabel =
      bookDateValue && !Number.isNaN(bookDateValue.getTime()) ? bookDateValue.toISOString().slice(0, 10) : "";
    const draft = {
      companyId: company.id,
      actorId,
      bookId: book.id,
      bookDate: bookDateValue,
      bookBalance,
      actualBalance,
      variance,
      varianceType,
      varianceNote: varianceNoteRaw,
      handoverTo,
      handoverNote,
      handoverTreasuryId,
    };

    // The window before the close: the same save inside a transaction it throws
    // away. Closing hands real cash to a treasury, so it is shown first.
    if (body?.action === "preview") {
      try {
        return NextResponse.json(await previewDailyClose(draft));
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
        }
        console.error("[workshop-daily/close] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الإقفال. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const closed = await closeWorkshopDay(draft);

    return NextResponse.json({
      id: closed.bookId,
      bookDate: closed.bookDate,
      status: closed.status,
      bookBalance: closed.bookBalance,
      actualBalance: closed.actualBalance,
      variance: closed.variance,
      varianceType: closed.varianceType,
      handoverAmount: closed.bookBalance,
      handoverTo: closed.handoverTo,
      handoverTreasuryId: closed.receivingTreasuryId,
      handoverTreasuryName: closed.receivingTreasuryName,
      totals: { ...totals, bookBalance, actualBalance, variance, varianceType },
      openingBalanceForNextDay: bookBalance,
    });
  } catch (error) {
    if (process.env.NODE_ENV !== "production") console.error("workshop close failed", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
