import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { sourceText } from "@/lib/journal-source-label";
import { printDate, printNumber, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * One journal entry as its own printable page.
 *
 * The journal screen printed a single entry by building the sheet in the browser
 * and pushing it into a tab opened after an await — the tab that has no document.
 * The entry is a page now, read from the same lines the screen reads, with the
 * debit and credit columns, the totals, and the three signatures underneath.
 *
 * Every refusal and every failure ends on a page in Arabic with the way forward.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePageAccess("journal");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض قيود اليومية.", "اطلب من المدير العام أن يضيف صلاحية دفتر اليومية لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { id } = await params;
    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";

    const entry = await prisma.journalEntry.findUnique({
      where: { id },
      include: {
        company: { select: { name: true, nameAr: true } },
        items: {
          include: { account: { select: { code: true, name: true } } },
          orderBy: { id: "asc" },
        },
      },
    });
    if (!entry) {
      return messagePage("القيد غير موجود", "هذا القيد غير موجود، أو تم حذفه.", "ارجع لدفتر اليومية واختر القيد من القائمة ثم اضغط زر الطباعة.", 404);
    }

    let totalDebit = 0;
    let totalCredit = 0;
    const rows: PrintCell[][] = entry.items.map((line) => {
      totalDebit += Number(line.debit ?? 0);
      totalCredit += Number(line.credit ?? 0);
      return [
        { text: `${line.account?.code ?? ""} — ${line.account?.name ?? ""}`, align: "start" },
        { text: line.debit ? printNumber(line.debit, lang) : "—", align: "end" },
        { text: line.credit ? printNumber(line.credit, lang) : "—", align: "end" },
      ];
    });

    const html = renderPrintDocument({
      lang,
      company: null,
      title: lang === "ar" ? `قيد ${entry.entryNumber}` : `Entry ${entry.entryNumber}`,
      subtitle: entry.company ? (entry.company.nameAr || entry.company.name || "") : "",
      meta: [
        { label: lang === "ar" ? "التاريخ" : "Date", value: printDate(entry.date, lang) },
        { label: lang === "ar" ? "البيان" : "Description", value: entry.description || "—" },
        // The same helper the details panel uses: the paper and the screen name
        // the source identically, and neither prints a database id.
        { label: lang === "ar" ? "المصدر" : "Source", value: sourceText(entry) },
        { label: lang === "ar" ? "عدد السطور" : "Lines", value: String(entry.items.length) },
      ],
      columns: [
        { label: lang === "ar" ? "الحساب" : "Account" },
        { label: lang === "ar" ? "مدين" : "Debit", align: "end", width: "28mm", nowrap: true },
        { label: lang === "ar" ? "دائن" : "Credit", align: "end", width: "28mm", nowrap: true },
      ],
      rows,
      totals: [
        { text: lang === "ar" ? "الإجمالي" : "Total", align: "end", strong: true },
        { text: printNumber(totalDebit, lang), align: "end", strong: true },
        { text: printNumber(totalCredit, lang), align: "end", strong: true },
      ],
      signatures: [
        lang === "ar" ? "المعد" : "Prepared",
        lang === "ar" ? "المراجع" : "Reviewed",
        lang === "ar" ? "الاعتماد" : "Approved",
      ],
      emptyText: printText(lang, "common.noData"),
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز القيد",
      "حصل خطأ أثناء تجهيز القيد، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح دفتر اليومية من القائمة واطبع من هناك.",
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
<a href="/accounting/journal">الرجوع إلى دفتر اليومية</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
