import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * Departments and job titles as their own printable pages.
 *
 * Both lists printed through the browser sheet into a tab opened after an await,
 * which is the tab that has no document in it. They are real pages now, built
 * from the same rows the screen reads, and every refusal or failure ends on a
 * page in Arabic with the way forward.
 *
 * One route, two lists: /print/departments/departments and
 * /print/departments/job-titles.
 */
type Kind = "departments" | "job-titles";

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  try {
    const actor = await requirePageAccess("hrSettings");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض الأقسام والمسميات.", "اطلب من المدير العام أن يضيف صلاحية الأقسام لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { kind } = await params;
    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const which: Kind = kind === "job-titles" ? "job-titles" : "departments";

    if (which === "departments") {
      const departments = await prisma.department.findMany({
        orderBy: [{ code: "asc" }],
        select: {
          id: true, code: true, name: true, nameAr: true,
          Company: { select: { name: true, nameAr: true } },
          _count: { select: { Employees: true } },
        },
      });
      const rows: PrintCell[][] = departments.map((department) => [
        { text: department.code, align: "start" },
        { text: lang === "ar" ? (department.nameAr || department.name) : department.name, align: "start" },
        { text: (lang === "ar" ? (department.Company?.nameAr || department.Company?.name) : department.Company?.name) || "—", align: "start" },
        { text: String(department._count?.Employees ?? 0), align: "end" },
      ]);
      return sheet(lang, which, [
        { label: lang === "ar" ? "الكود" : "Code", nowrap: true, width: "22mm" },
        { label: lang === "ar" ? "اسم القسم" : "Department" },
        { label: lang === "ar" ? "الشركة" : "Company", width: "45mm" },
        { label: lang === "ar" ? "عدد الموظفين" : "Employees", align: "end", width: "26mm" },
      ], rows, String(rows.length));
    }

    const titles = await prisma.jobTitle.findMany({
      orderBy: [{ code: "asc" }],
      select: {
        id: true, code: true, title: true, titleAr: true,
        Department: { select: { name: true, nameAr: true } },
      },
    });
    const rows: PrintCell[][] = titles.map((title) => [
      { text: title.code || "—", align: "start" },
      { text: lang === "ar" ? (title.titleAr || title.title) : title.title, align: "start" },
      {
        text: title.Department
          ? (lang === "ar" ? (title.Department.nameAr || title.Department.name) : title.Department.name)
          : (lang === "ar" ? "عام" : "General"),
        align: "start",
      },
    ]);
    return sheet(lang, which, [
      { label: lang === "ar" ? "الكود" : "Code", nowrap: true, width: "22mm" },
      { label: lang === "ar" ? "المسمى الوظيفي" : "Job title" },
      { label: lang === "ar" ? "القسم" : "Department", width: "55mm" },
    ], rows, String(rows.length));
  } catch {
    return messagePage(
      "تعذر تجهيز القائمة",
      "حصل خطأ أثناء تجهيز القائمة، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الأقسام والمسميات من القائمة واطبع من هناك.",
      500,
    );
  }
}

function sheet(
  lang: "ar" | "en",
  which: Kind,
  columns: { label: string; align?: "start" | "center" | "end"; width?: string; nowrap?: boolean }[],
  rows: PrintCell[][],
  count: string,
) {
  const departments = which === "departments";
  const title = departments
    ? (lang === "ar" ? "الأقسام" : "Departments")
    : (lang === "ar" ? "المسميات الوظيفية" : "Job titles");
  const html = renderPrintDocument({
    lang,
    company: null,
    title,
    meta: [
      { label: lang === "ar" ? "عدد الصفوف" : "Rows", value: count },
      { label: lang === "ar" ? "الفترة" : "Period", value: lang === "ar" ? "كل السجلات" : "All records" },
    ],
    columns,
    rows,
    emptyText: printText(lang, "common.noData"),
  });
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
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
<a href="/hr/departments">الرجوع إلى الأقسام والمسميات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
