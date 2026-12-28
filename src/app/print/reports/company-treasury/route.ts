import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { printNumber, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * The companies' treasury report as its own printable page.
 *
 * The screen built the sheet in the browser and pushed it into a tab opened after
 * an await, and that tab had no document — the button printed a blank page. The
 * report is a page now: it asks the same endpoint the screen asks, with this
 * request's own period and session, so the paper carries the numbers on the
 * screen and can be reopened for the same period.
 *
 * Every refusal and every failure ends on a page in Arabic with the way forward.
 */
type Row = {
  company: string;
  opening: number;
  incoming: number;
  outgoing: number;
  toShared: number;
  fromShared: number;
  closing: number;
  commitments?: { investorProfit?: number; payroll?: number; expenses?: number };
};

export async function GET(request: Request) {
  try {
    const actor = await requirePageAccess("reports");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض تقارير الخزينة.", "اطلب من المدير العام أن يضيف صلاحية التقارير لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const cookie = request.headers.get("cookie") ?? "";

    // The period the screen is on travels with the link.
    const params = new URLSearchParams();
    for (const key of ["period", "from", "to", "companyId"]) {
      const value = url.searchParams.get(key);
      if (value) params.set(key, value);
    }
    const target = `${url.origin}/api/reports/company-treasury?${params.toString()}`;
    const response = await fetch(target, { cache: "no-store", headers: cookie ? { cookie } : undefined });
    if (!response.ok) {
      return messagePage("تعذر تجهيز التقرير", "لم نتمكن من قراءة بيانات الخزينة، فلم تُطبع الورقة.", "أعد المحاولة، ولو تكرر الخطأ افتح تقرير خزينة الشركة من القائمة.", 502);
    }
    const body = await response.json().catch(() => null);
    const rows: Row[] = Array.isArray(body?.rows) ? body.rows : Array.isArray(body) ? body : [];
    const label: string = typeof body?.label === "string" ? body.label : "";

    const cells: PrintCell[][] = rows.map((row) => [
      { text: row.company, align: "start" },
      { text: printNumber(row.opening, lang), align: "end" },
      { text: printNumber(row.incoming, lang), align: "end" },
      { text: printNumber(row.outgoing, lang), align: "end" },
      { text: printNumber(row.toShared, lang), align: "end" },
      { text: printNumber(row.fromShared, lang), align: "end" },
      { text: printNumber(row.closing, lang), align: "end", strong: true },
      { text: printNumber(row.commitments?.investorProfit ?? 0, lang), align: "end" },
      { text: printNumber(row.commitments?.payroll ?? 0, lang), align: "end" },
      { text: printNumber(row.commitments?.expenses ?? 0, lang), align: "end" },
    ]);

    const html = renderPrintDocument({
      lang,
      landscape: true,
      company: null,
      title: lang === "ar" ? "خزينة الشركات" : "Companies treasury",
      meta: [
        { label: lang === "ar" ? "الفترة" : "Period", value: label || (lang === "ar" ? "حسب فلتر الشاشة" : "As filtered on the screen") },
        { label: lang === "ar" ? "عدد الصفوف" : "Rows", value: String(cells.length) },
      ],
      columns: [
        { label: lang === "ar" ? "الشركة" : "Company" },
        { label: lang === "ar" ? "رصيد أول المدة" : "Opening", align: "end", width: "24mm", nowrap: true },
        { label: lang === "ar" ? "وارد" : "In", align: "end", width: "20mm", nowrap: true },
        { label: lang === "ar" ? "صادر" : "Out", align: "end", width: "20mm", nowrap: true },
        { label: lang === "ar" ? "تحويلات للخزنة الرئيسية" : "To shared", align: "end", width: "26mm", nowrap: true },
        { label: lang === "ar" ? "تحويلات منها" : "From shared", align: "end", width: "24mm", nowrap: true },
        { label: lang === "ar" ? "رصيد آخر المدة" : "Closing", align: "end", width: "24mm", nowrap: true },
        { label: lang === "ar" ? "أرباح مستثمرين" : "Investor profit", align: "end", width: "24mm", nowrap: true },
        { label: lang === "ar" ? "رواتب" : "Payroll", align: "end", width: "20mm", nowrap: true },
        { label: lang === "ar" ? "مصروفات" : "Expenses", align: "end", width: "20mm", nowrap: true },
      ],
      rows: cells,
      emptyText: printText(lang, "common.noData"),
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز التقرير",
      "حصل خطأ أثناء تجهيز تقرير خزينة الشركات، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح التقرير من القائمة واطبع من هناك.",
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
<a href="/reports/company-treasury">الرجوع إلى تقرير خزينة الشركات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
