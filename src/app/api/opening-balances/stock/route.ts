import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { AccountingError } from "@/lib/accounting/journal";
import { postOpeningStock, openingStockCandidates, OPENING_STOCK_REF } from "@/lib/accounting/opening-stock-service";
import { previewOpeningStock } from "@/lib/accounting/preview-opening-stock";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Post the value of opening stock that arrived after the opening entry.
 *
 * A company posts its opening balances and then brings goods in from the stock
 * screen (or the product import), which writes an OPENING_IN movement. Those
 * units sit on the shelf with no value in the ledger, and the opening-balances
 * screen now says so — a warning with no way out is worse than no warning, so
 * this posts the missing part.
 *
 * One entry per product, each carrying the product as its `referenceId`: that
 * is what makes a second click harmless. The entry already exists, so the
 * product is skipped and the amount left to post is zero. Nothing is ever
 * posted twice, and no value is invented: the figure is the product's purchase
 * price times the units its OPENING_IN movements brought in.
 */

export { OPENING_STOCK_REF };

async function GET__raw(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const companyId = (new URL(request.url).searchParams.get("companyId") ?? "").trim();
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    const { candidates } = await openingStockCandidates(companyId);
    return NextResponse.json({
      count: candidates.length,
      value: Math.round(candidates.reduce((sum, row) => sum + row.value, 0) * 100) / 100,
      items: candidates,
    });
  } catch (error) {
    console.error("GET /api/opening-balances/stock failed", error);
    return NextResponse.json({ error: "تعذر تحميل قيمة المخزون غير المرحّل. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId.trim() : "";
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة", code: "CROSS_COMPANY_FORBIDDEN" }, { status: 403 });
    }
    // What this posting will do, before it does it.
    if (body?.action === "preview") {
      return NextResponse.json(await previewOpeningStock({ companyId, productIds: body?.productIds }));
    }

    const result = await postOpeningStock({ companyId, productIds: body?.productIds });

    const total = Math.round(result.reduce((sum, row) => sum + row.value, 0) * 100) / 100;
    if (result.length === 0) {
      // Pressing the button twice is not an error: there is simply nothing left
      // to post, and saying so is the honest answer.
      return NextResponse.json({ posted: 0, value: 0, items: [], message: "مفيش مخزون افتتاحي غير مرحّل — كل القيمة اللي على الرف موجودة في الدفاتر." });
    }
    return NextResponse.json({
      posted: result.length,
      value: total,
      items: result.map((row) => ({ productId: row.productId, productName: row.productName, value: row.value })),
      message: `اترحّل ${result.length} صنف بقيمة ${total} ج.م. كرصيد افتتاحي (مدين مخزون / دائن 3900).`,
    });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("POST /api/opening-balances/stock failed", error);
    return NextResponse.json({ error: "تعذر ترحيل قيمة المخزون. لم يتم حفظ أي بيانات.", code: "POST_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
