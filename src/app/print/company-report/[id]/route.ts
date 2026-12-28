import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { printNumber, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * A company's financial report as its own printable page.
 *
 * The screen printed through the browser sheet into a tab opened after an await —
 * the tab with no document in it. The report is a page now: it asks the same
 * endpoint with the same period and this request's session, and prints the same
 * ten lines in the same order as the screen.
 *
 * Every refusal and every failure ends on a page in Arabic with the way forward.
 */
type ReportBody = {
  company?: { name?: string; nameAr?: string };
  incomeStatement?: {
    salesRevenue: number; salesReturns: number; costOfGoodsSold: number; grossProfit: number;
    expenses: number; payrollCost: number; netProfit: number;
  };
  cashPosition?: { cashIn: number; cashOut: number; netCash: number };
  sales?: { count: number };
  purchases?: { count: number };
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePageAccess("companies");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض التقرير المالي للشركة.", "اطلب من المدير العام أن يضيف صلاحية الشركات لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { id } = await params;
    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const cookie = request.headers.get("cookie") ?? "";

    const qs = new URLSearchParams();
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    const response = await fetch(`${url.origin}/api/companies/${encodeURIComponent(id)}/report?${qs.toString()}`, {
      cache: "no-store",
      headers: cookie ? { cookie } : undefined,
    });
    if (!response.ok) {
      return messagePage("تعذر تجهيز التقرير", "لم نتمكن من قراءة بيانات الشركة، فلم تُطبع الورقة.", "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الشركة من القائمة.", 502);
    }
    const report = (await response.json().catch(() => null)) as ReportBody | null;
    if (!report?.company || !report.incomeStatement || !report.cashPosition) {
      return messagePage("لا توجد بيانات", "لم يرجع التقرير أي بيانات لهذه الفترة.", "اختر فترة أخرى من صفحة الشركة ثم اطبع.", 404);
    }

    const ar = lang === "ar";
    const statement = report.incomeStatement;
    const rows: PrintCell[][] = [
      [{ text: ar ? "إيرادات المبيعات" : "Sales revenue", align: "start" }, { text: printNumber(statement.salesRevenue, lang), align: "end" }],
      [{ text: ar ? "مردودات المبيعات" : "Sales returns", align: "start" }, { text: printNumber(-Math.abs(statement.salesReturns), lang), align: "end" }],
      [{ text: ar ? "تكلفة المبيعات" : "Cost of goods sold", align: "start" }, { text: printNumber(-Math.abs(statement.costOfGoodsSold), lang), align: "end" }],
      [{ text: ar ? "إجمالي الربح" : "Gross profit", align: "start", strong: true }, { text: printNumber(statement.grossProfit, lang), align: "end", strong: true }],
      [{ text: ar ? "المصروفات" : "Expenses", align: "start" }, { text: printNumber(-Math.abs(statement.expenses), lang), align: "end" }],
      [{ text: ar ? "تكلفة الرواتب" : "Payroll cost", align: "start" }, { text: printNumber(-Math.abs(statement.payrollCost), lang), align: "end" }],
      [{ text: ar ? "صافي الربح" : "Net profit", align: "start", strong: true }, { text: printNumber(statement.netProfit, lang), align: "end", strong: true }],
      [{ text: ar ? "النقدية الداخلة" : "Cash in", align: "start" }, { text: printNumber(report.cashPosition.cashIn, lang), align: "end" }],
      [{ text: ar ? "النقدية الخارجة" : "Cash out", align: "start" }, { text: printNumber(report.cashPosition.cashOut, lang), align: "end" }],
      [{ text: ar ? "صافي النقدية" : "Net cash", align: "start", strong: true }, { text: printNumber(report.cashPosition.netCash, lang), align: "end", strong: true }],
    ];

    const company = report.company.nameAr || report.company.name || "";
    const html = renderPrintDocument({
      lang,
      company: null,
      title: ar ? `تقرير مالي — ${company}` : `Financial report — ${company}`,
      subtitle: company,
      meta: [
        { label: ar ? "من" : "From", value: from || "—" },
        { label: ar ? "إلى" : "To", value: to || "—" },
        { label: ar ? "عدد الفواتير" : "Invoices", value: String(report.sales?.count ?? 0) },
        { label: ar ? "عدد المشتريات" : "Purchases", value: String(report.purchases?.count ?? 0) },
      ],
      columns: [
        { label: ar ? "البيان" : "Line" },
        { label: ar ? "المبلغ (ج.م)" : "Amount (EGP)", align: "end", width: "45mm", nowrap: true },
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
      "تعذر تجهيز التقرير",
      "حصل خطأ أثناء تجهيز التقرير المالي، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الشركة من القائمة واطبع من هناك.",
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
<a href="/companies">الرجوع إلى الشركات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
