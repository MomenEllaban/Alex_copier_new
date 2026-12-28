import { NextResponse } from "next/server";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { withApiErrors } from "@/lib/api-errors";
import { printNumber, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * The opening-balances review sheet, rendered on the server from the figures the
 * reviewer is looking at.
 *
 * The sheet is a review of PROPOSED balances, so its numbers live in the boxes on
 * the screen until they are posted; nothing on the server holds them. Printing the
 * stored suggestions would have printed different figures from the ones the
 * reviewer signed, so the page posts its own lines here and gets the sheet back as
 * HTML. The browser prints that HTML in a frame inside the same page: no tab, no
 * stored draft to go stale, and what is signed is what is on the paper.
 */

type Line = { section: string; label: string; value: number };
type Body = { companyName?: string; date?: string; stockValue?: number; lang?: string; lines?: Line[] };

async function POST__raw(request: Request) {
  try {
    // The sheet carries the figures that are about to be posted, so it asks for
    // the same action the posting does — not merely the page.
    const actor = await requireAction("companies", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return messagePage(
        authed ? "ليس لديك صلاحية" : "انتهت الجلسة",
        authed
          ? "ليس لديك صلاحية لعرض الأرصدة الافتتاحية."
          : "انتهت جلستك أو لم تسجل الدخول.",
        authed
          ? "اطلب من المدير العام أن يضيف صلاحية الشركات لدورك، ثم اطبع الصفحة مرة أخرى."
          : "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.",
        authed ? 403 : 401,
      );
    }

    const body = (await request.json().catch(() => null)) as Body | null;
    const lines = Array.isArray(body?.lines) ? body!.lines! : [];
    if (lines.length === 0) {
      return messagePage(
        "لا توجد بنود للطباعة",
        "الصفحة لم ترسل أي بند، فلم تُطبع الورقة.",
        "اختر شركة فيها أرصدة مقترحة، ثم اضغط زر الطباعة مرة أخرى.",
        400,
      );
    }

    const lang: "ar" | "en" = body?.lang === "en" ? "en" : "ar";
    const rows: PrintCell[][] = [];
    let currentSection = "";
    for (const line of lines) {
      const section = String(line.section ?? "");
      if (section !== currentSection) {
        currentSection = section;
        rows.push([
          { text: `— ${section} —`, align: "start", strong: true, muted: true },
          { text: "", align: "end" },
        ]);
      }
      rows.push([
        { text: String(line.label ?? ""), align: "start" },
        { text: printNumber(Number(line.value) || 0, lang), align: "end" },
      ]);
    }

    const html = renderPrintDocument({
      lang,
      company: null,
      title: lang === "ar" ? "ورقة مراجعة الأرصدة الافتتاحية" : "Opening balances review sheet",
      subtitle: body?.companyName ? String(body.companyName) : undefined,
      meta: [
        { label: lang === "ar" ? "الشركة" : "Company", value: String(body?.companyName ?? "—") },
        { label: lang === "ar" ? "تاريخ الترحيل" : "Posting date", value: String(body?.date ?? "—") },
        { label: lang === "ar" ? "قيمة المخزون" : "Stock value", value: printNumber(Number(body?.stockValue) || 0, lang) },
      ],
      columns: [
        { label: lang === "ar" ? "البيان" : "Line" },
        { label: lang === "ar" ? "الرصيد المقترح" : "Proposed balance", align: "end", width: "40mm", nowrap: true },
      ],
      rows,
      emptyText: lang === "ar" ? "لا توجد بنود" : "No lines",
      signatures: lang === "ar"
        ? ["المراجع", "المحاسب", "المدير العام"]
        : ["Reviewer", "Accountant", "General manager"],
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز الورقة",
      "حصل خطأ أثناء تجهيز ورقة المراجعة، فلم تُطبع.",
      "أعد المحاولة، ولو تكرر الخطأ حدّث الصفحة واختر الشركة من جديد.",
      500,
    );
  }
}

/** A refusal the person can read, with the way forward on it. */
function messagePage(title: string, message: string, hint: string, status: number) {
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title>
<style>
body { font-family: "Segoe UI", Tahoma, "Noto Naskh Arabic", sans-serif; background: #f5f8fa; color: #17283a; margin: 0; padding: 40px 20px; }
.box { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #b9c7d1; border-radius: 12px; padding: 24px; }
h1 { font-size: 20px; margin: 0 0 12px; }
p { font-size: 15px; line-height: 1.8; margin: 0 0 10px; }
.hint { color: #4a6076; }
</style></head><body><div class="box"><h1>${title}</h1><p>${message}</p><p class="hint">${hint}</p></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

export const POST = withApiErrors(POST__raw);
