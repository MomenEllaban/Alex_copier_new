import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { printLabels, printNumber, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * A company's chart of accounts as its own printable page.
 *
 * The screen built the sheet in the browser and pushed it into a tab opened after
 * an await; that tab had no document, so the button printed a blank page. The
 * chart is a real page now, built from the same accounts and the same journal
 * lines the screen reads, so the paper and the screen cannot disagree.
 *
 * Every way this can fail ends on a page in Arabic that says what happened and
 * what to do next. A print button must never open a blank tab.
 */
const TYPE_LABELS: Record<"ar" | "en", Record<string, string>> = {
  ar: { ASSET: "أصول", LIABILITY: "التزامات", EQUITY: "حقوق ملكية", REVENUE: "إيرادات", EXPENSE: "مصروفات" },
  en: { ASSET: "Assets", LIABILITY: "Liabilities", EQUITY: "Equity", REVENUE: "Revenue", EXPENSE: "Expenses" },
};

export async function GET(request: Request, { params }: { params: Promise<{ companyId: string }> }) {
  try {
    const actor = await requirePageAccess("chartOfAccounts");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض دليل الحسابات.", "اطلب من المدير العام أن يضيف صلاحية دليل الحسابات لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { companyId } = await params;
    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const labels = printLabels(lang);

    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return messagePage("شركة أخرى", "دليل الحسابات هذا لشركة ليست ضمن شركتك.", "اختر الشركة من أعلى الشاشة ثم اطبع.", 403);
    }

    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { name: true, nameAr: true },
    });
    if (!company) {
      return messagePage("الشركة غير موجودة", "هذه الشركة غير موجودة، أو تم حذفها.", "ارجع لصفحة دليل الحسابات واختر الشركة من جديد.", 404);
    }

    const [accounts, sums] = await Promise.all([
      prisma.account.findMany({
        where: { companyId },
        orderBy: { code: "asc" },
        select: { id: true, code: true, name: true, accountType: true, isActive: true },
      }),
      prisma.journalEntryItem.groupBy({
        by: ["accountId"],
        where: { journalEntry: { companyId } },
        _sum: { debit: true, credit: true },
      }),
    ]);

    // The balance is the one the journal lines give, exactly as the screen shows
    // it: the stored column is dead and never moves.
    const byAccount = new Map(
      sums.map((row) => [row.accountId, Math.round(((row._sum.debit ?? 0) - (row._sum.credit ?? 0)) * 100) / 100]),
    );
    const types = TYPE_LABELS[lang];
    const rows: PrintCell[][] = accounts.map((account) => [
      { text: account.code, align: "start" },
      { text: account.name, align: "start" },
      { text: types[account.accountType] ?? account.accountType, align: "start" },
      { text: printNumber(byAccount.get(account.id) ?? 0, lang), align: "end" },
      { text: account.isActive ? (lang === "ar" ? "نشط" : "Active") : (lang === "ar" ? "موقوف" : "Inactive"), align: "start" },
    ]);

    const html = renderPrintDocument({
      lang,
      company: null,
      title: lang === "ar" ? "دليل الحسابات" : "Chart of accounts",
      subtitle: company.nameAr || company.name || "",
      meta: [{ label: labels.period, value: lang === "ar" ? "كل الحسابات" : "All accounts" }],
      columns: [
        { label: lang === "ar" ? "الكود" : "Code", nowrap: true, width: "22mm" },
        { label: lang === "ar" ? "اسم الحساب" : "Account" },
        { label: lang === "ar" ? "النوع" : "Type", width: "28mm" },
        { label: lang === "ar" ? "الرصيد" : "Balance", align: "end", width: "30mm", nowrap: true },
        { label: lang === "ar" ? "الحالة" : "Status", width: "20mm" },
      ],
      rows,
      emptyText: printText(lang, "common.noData"),
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز الدليل",
      "حصل خطأ أثناء تجهيز دليل الحسابات، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ ارجع لصفحة دليل الحسابات واختر الشركة من جديد.",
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
<a href="/accounts">الرجوع إلى دليل الحسابات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
