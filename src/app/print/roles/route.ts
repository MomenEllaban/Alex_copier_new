import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { ACTION_LABELS, displayPageName, type ActionKey } from "@/lib/rbac-catalog";
import { printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * The roles-and-permissions matrix as its own printable page.
 *
 * The screen prints one role at a time and builds the sheet in the browser; the
 * question Momen asks of paper is "who can do what", so the sheet is the whole
 * matrix, one column per role, on a landscape page.
 *
 * The matrix is read from the same endpoints the screen reads, with this
 * request's own session forwarded — the server-side fetch is a new request and
 * would otherwise arrive as an anonymous caller. The API keeps the authority:
 * if the caller may not see roles, the sheet is refused in Arabic rather than
 * printed empty.
 */

type MatrixAction = { key: string; isAllowed: boolean };
type MatrixPage = { key: string; name: string; group?: string | null; sortOrder: number; canView: boolean; actions: MatrixAction[] };

export async function GET(request: Request) {
  try {
    const actor = await requirePageAccess("rolesPermissions");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض الأدوار والصلاحيات.", "اطلب من المدير العام أن يضيف صلاحية الأدوار لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const cookie = request.headers.get("cookie") ?? "";
    const getJson = async (path: string) => {
      const response = await fetch(`${url.origin}${path}`, {
        cache: "no-store",
        headers: cookie ? { cookie } : undefined,
      });
      if (!response.ok) return null;
      return response.json().catch(() => null);
    };

    const rolesBody = await getJson("/api/roles");
    if (!Array.isArray(rolesBody)) {
      return messagePage("تعذر تجهيز المصفوفة", "لم نتمكن من قراءة الأدوار، فلم تُطبع الورقة.", "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الأدوار والصلاحيات من القائمة.", 502);
    }
    const roles = (rolesBody as { id: string; name: string }[]).filter((role) => role?.id && role?.name);

    const perRole = [] as { name: string; allowed: Set<string>; pages: MatrixPage[] }[];
    for (const role of roles) {
      const body = await getJson(`/api/roles/${encodeURIComponent(role.id)}/permissions`);
      const pages: MatrixPage[] = Array.isArray(body?.pages) ? body.pages : [];
      const allowed = new Set<string>();
      for (const page of pages) {
        if (page.canView) allowed.add(`${page.key}:view`);
        for (const action of page.actions ?? []) {
          if (action.isAllowed) allowed.add(`${page.key}:${action.key}`);
        }
      }
      perRole.push({ name: role.name, allowed, pages });
    }
    if (perRole.length === 0) {
      return messagePage("لا توجد أدوار", "لا يوجد أي دور لعرضه في المصفوفة.", "أنشئ دورًا من صفحة الأدوار والصلاحيات ثم اطبع.", 404);
    }

    const basePages = [...(perRole[0]?.pages ?? [])].sort(
      (a, b) => (a.group ?? "").localeCompare(b.group ?? "") || a.sortOrder - b.sortOrder,
    );
    const actionLabels = ACTION_LABELS[lang];
    // A page and its actions read as one block: the page row is shaded, and every
    // action row carries the page's own name, because a row that printed a bare
    // «إضافة» said nothing about what was being added — and a grey band is not
    // something a black-and-white printer is obliged to keep.
    const rows: PrintCell[][] = [];
    for (const page of basePages) {
      const pageName = displayPageName(page.name, page.key, lang);
      rows.push([
        { text: pageName, align: "start", strong: true },
        ...perRole.map<PrintCell>((role) => ({
          text: role.allowed.has(`${page.key}:view`) ? "✓" : "—",
          align: "center",
          strong: true,
        })),
      ]);
      for (const action of page.actions) {
        if (action.key === "view") continue;
        const verb = actionLabels[action.key as ActionKey] ?? action.key;
        rows.push([
          { text: `    ${pageName} — ${verb}`, align: "start" },
          ...perRole.map<PrintCell>((role) => ({
            text: role.allowed.has(`${page.key}:${action.key}`) ? "✓" : "—",
            align: "center",
          })),
        ]);
      }
    }

    const html = renderPrintDocument({
      lang,
      landscape: true,
      company: null,
      title: lang === "ar" ? "الأدوار والصلاحيات" : "Roles and permissions",
      subtitle: lang === "ar" ? "من يقدر يعمل إيه" : "Who can do what",
      meta: [
        { label: lang === "ar" ? "عدد الأدوار" : "Roles", value: String(perRole.length) },
        { label: lang === "ar" ? "عدد الصلاحيات" : "Permissions", value: String(rows.length) },
      ],
      columns: [
        { label: lang === "ar" ? "الصفحة والصلاحية" : "Page and permission", width: "62mm" },
        ...perRole.map((role) => ({ label: role.name, align: "center" as const, width: "21mm", nowrap: true })),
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
      "تعذر تجهيز المصفوفة",
      "حصل خطأ أثناء تجهيز مصفوفة الأدوار، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الأدوار والصلاحيات من القائمة واطبع من هناك.",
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
<a href="/roles">الرجوع إلى الأدوار والصلاحيات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
