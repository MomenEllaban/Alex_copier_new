import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { ROLES, ROLE_LABELS_AR } from "@/lib/permissions";
import { printLabels, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * The users list as its own printable page.
 *
 * The screen built the sheet in the browser and pushed it into a tab opened after
 * an await, and that tab had no document — the button printed a blank page. The
 * list is a real page now, built from the same rows the screen reads, so a printed
 * users list can be handed to whoever checks accounts.
 *
 * Every way this can fail ends on a page in Arabic that says what happened and
 * what to do next.
 */
export async function GET(request: Request) {
  try {
    const actor = await requirePageAccess("users");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض المستخدمين.", "اطلب من المدير العام أن يضيف صلاحية المستخدمين لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const labels = printLabels(lang);

    const users = await prisma.user.findMany({
      orderBy: [{ isActive: "desc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        phone: true,
        role: true,
        isActive: true,
        companyId: true,
        roleRef: { select: { name: true } },
        company: { select: { name: true, nameAr: true } },
      },
    });

    const roleLabels = ROLE_LABELS_AR as Record<string, string>;
    const rows: PrintCell[][] = users.map((user) => [
      { text: user.name, align: "start" },
      { text: user.phone, align: "start" },
      {
        text: user.roleRef?.name
          || roleLabels[user.role as keyof typeof roleLabels]
          || (ROLES as Record<string, string>)[user.role as keyof typeof ROLES]
          || user.role,
        align: "start",
      },
      {
        text: user.company
          ? (user.company.nameAr || user.company.name || "")
          : (lang === "ar" ? "كل الشركات" : "All companies"),
        align: "start",
      },
      { text: user.isActive ? (lang === "ar" ? "نشط" : "Active") : (lang === "ar" ? "موقوف" : "Inactive"), align: "start" },
    ]);

    const html = renderPrintDocument({
      lang,
      company: null,
      title: lang === "ar" ? "المستخدمون" : "Users",
      meta: [
        { label: lang === "ar" ? "عدد المستخدمين" : "Users", value: String(rows.length) },
        { label: labels.period, value: lang === "ar" ? "كل المستخدمين" : "All users" },
      ],
      columns: [
        { label: lang === "ar" ? "الاسم" : "Name" },
        { label: lang === "ar" ? "اسم المستخدم" : "Username", nowrap: true, width: "34mm" },
        { label: lang === "ar" ? "الدور" : "Role", width: "38mm" },
        { label: lang === "ar" ? "الشركة" : "Company", width: "38mm" },
        { label: lang === "ar" ? "الحالة" : "Status", width: "20mm" },
      ],
      rows,
      emptyText: printText(lang, "noData"),
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز القائمة",
      "حصل خطأ أثناء تجهيز قائمة المستخدمين، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ ارجع لصفحة المستخدمين واطبع من هناك.",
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
<a href="/settings">الرجوع إلى المستخدمين</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
