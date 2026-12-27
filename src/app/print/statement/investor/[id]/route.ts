import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { buildInvestorStatement, buildInvestorStatementPrintHtml } from "@/lib/investor-statement";

/**
 * An investor statement as its own page.
 *
 * The statement had no address: printing it built the sheet in the browser and
 * pushed it into a tab opened after an await, and a tab with no document in it
 * printed a blank page. The sheet is built here, from the same investor record
 * and the same builder the statement window uses, so the paper carries the
 * numbers the screen shows.
 *
 * Every way this can fail ends on a page in Arabic that says what happened and
 * what to do next. A blank tab is the one outcome a print button must never have.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePageAccess("investors");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض كشف حساب المستثمر.", "اطلب من المدير العام أن يضيف صلاحية المستثمرين لدورك، ثم افتح الكشف من صفحة المستثمرين.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { id } = await params;
    const url = new URL(request.url);
    const locale = url.searchParams.get("lang") === "en" ? "en" : "ar";

    const investor = await prisma.investor.findUnique({
      where: { id },
      include: {
        company: { select: { id: true, name: true, nameAr: true } },
        distributions: {
          include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
          orderBy: { createdAt: "desc" },
        },
        treasuryTransactions: {
          where: { status: "POSTED" },
          select: {
            id: true,
            voucherNumber: true,
            voucherType: true,
            direction: true,
            amount: true,
            transactionDate: true,
            description: true,
            status: true,
            reversedTransactionId: true,
            treasuryId: true,
            treasury: { select: { id: true, name: true, type: true } },
            createdAt: true,
          },
          orderBy: { transactionDate: "desc" },
        },
      },
    });
    if (!investor) {
      return messagePage("المستثمر غير موجود", "هذا المستثمر غير موجود، أو تم حذفه.", "ارجع لصفحة المستثمرين واختر المستثمر من القائمة ثم اضغط زر الطباعة.", 404);
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, investor.companyId)) {
      return messagePage("شركة أخرى", "هذا المستثمر ليس ضمن شركتك.", "افتح الكشف من حساب مستخدم له صلاحية على شركة المستثمر.", 403);
    }

    const statement = buildInvestorStatement(
      {
        ...investor,
        companyName: investor.company?.nameAr || investor.company?.name || null,
      },
      investor.distributions,
      investor.treasuryTransactions,
      undefined,
      locale,
    );

    const company = investor.companyId
      ? await prisma.company.findUnique({
          where: { id: investor.companyId },
          select: { name: true, nameAr: true, address: true, phone: true, email: true, taxNumber: true, tradeRegister: true },
        })
      : null;

    const html = buildInvestorStatementPrintHtml(statement, company, new Date().toISOString(), locale);
    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز الكشف",
      "حصل خطأ أثناء تجهيز كشف حساب المستثمر، فلم تُطبع الورقة.",
      "أعد المحاولة مرة أخرى، ولو تكرر الخطأ ارجع لصفحة المستثمرين وافتح الكشف من هناك ثم اطبع.",
      500,
    );
  }
}

/** A refusal or a failure the person can read, with the way forward on it. */
function messagePage(title: string, message: string, hint: string, status: number) {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title>
<style>
body { font-family: "Segoe UI", Tahoma, "Noto Naskh Arabic", sans-serif; background: #f5f8fa; color: #17283a; margin: 0; padding: 40px 20px; }
.box { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #b9c7d1; border-radius: 12px; padding: 24px; }
h1 { font-size: 20px; margin: 0 0 12px; }
p { font-size: 15px; line-height: 1.8; margin: 0 0 10px; }
.hint { color: #4a6076; }
a { display: inline-block; margin-top: 8px; padding: 8px 14px; border-radius: 8px; background: #17476e; color: #fff; text-decoration: none; font-weight: 700; }
</style></head><body><div class="box"><h1>${title}</h1><p>${message}</p><p class="hint">${hint}</p>
<a href="/investors">الرجوع إلى المستثمرين</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
