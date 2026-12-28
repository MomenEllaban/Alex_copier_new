import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { ACTION_LABELS, ENTITY_LABELS, screenLabel } from "@/lib/audit-readability";
import { printNumber, printText, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * The audit log (سجل التغييرات) as its own printable page.
 *
 * The screen printed through the browser sheet into a tab opened after an await,
 * which is the tab with no document in it. The log is a page now, read from the
 * same endpoint with this request's filters and its own session forwarded, so a
 * printed log says exactly what the screen says — including the fields that
 * actually moved, with their old and new values.
 */

type AuditChange = { field: string; label: string; from: string; to: string };
type AuditRow = {
  id: string;
  createdAt: string;
  action: string;
  entity: string;
  entityId?: string | null;
  screen?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  changes?: AuditChange[];
  changedFields?: string[];
};

export async function GET(request: Request) {
  try {
    const actor = await requirePageAccess("auditLog");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض سجل التغييرات.", "اطلب من المدير العام أن يضيف صلاحية سجل التغييرات لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";
    const cookie = request.headers.get("cookie") ?? "";

    // The screen's own filters travel with the link, so the paper is the log the
    // reader was looking at, not the whole history.
    const params = new URLSearchParams();
    for (const key of ["actorId", "entity", "action", "screen", "from", "to", "q"]) {
      const value = url.searchParams.get(key);
      if (value) params.set(key, value);
    }
    params.set("page", "1");
    params.set("pageSize", "5000");

    const response = await fetch(`${url.origin}/api/audit-log?${params.toString()}`, {
      cache: "no-store",
      headers: cookie ? { cookie } : undefined,
    });
    if (!response.ok) {
      return messagePage("تعذر تجهيز السجل", "لم نتمكن من قراءة سجل التغييرات، فلم تُطبع الورقة.", "أعد المحاولة، ولو تكرر الخطأ افتح صفحة سجل التغييرات من القائمة.", 502);
    }
    const body = await response.json().catch(() => null);
    const rows: AuditRow[] = Array.isArray(body?.rows) ? body.rows : [];
    // The screen's endpoint caps a page at 200 rows and returns the real total.
    // A printed log that quietly stops at the screen's page size is a sheet that
    // argues with the client's accountant, so the paper says how much it holds.
    const total = Number(body?.total) > 0 ? Number(body.total) : rows.length;
    const capped = total > rows.length;

    const when = (value: string) => {
      try {
        return new Date(value).toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        });
      } catch {
        return value;
      }
    };
    const actorText = (row: AuditRow) => {
      if (row.actorId) return row.actorName || row.actorId;
      if (row.actorName) return `${lang === "ar" ? "النظام" : "System"} · ${row.actorName}`;
      return row.actorRole ? (lang === "ar" ? "مستخدم محذوف" : "Deleted user") : (lang === "ar" ? "النظام" : "System");
    };
    const changeText = (row: AuditRow) => {
      if (Array.isArray(row.changes) && row.changes.length > 0) {
        return row.changes
          .map((change) =>
            row.action === "CREATE"
              ? `${change.label}: ${change.to}`
              : row.action === "DELETE"
                ? `${change.label}: ${change.from}`
                : `${change.label}: ${lang === "ar" ? `من ${change.from} إلى ${change.to}` : `${change.from} → ${change.to}`}`,
          )
          .join(lang === "ar" ? "؛ " : "; ");
      }
      return (row.changedFields ?? []).join(lang === "ar" ? "، " : ", ");
    };

    const cells: PrintCell[][] = rows.map((row) => [
      { text: when(row.createdAt), align: "start" },
      { text: actorText(row), align: "start" },
      { text: ACTION_LABELS[row.action]?.[lang] ?? row.action, align: "start" },
      { text: ENTITY_LABELS[row.entity]?.[lang] ?? row.entity, align: "start" },
      { text: row.screen ? screenLabel(row.screen, lang) : "—", align: "start" },
      { text: changeText(row) || "—", align: "start" },
    ]);

    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const period = from || to
      ? `${lang === "ar" ? "من" : "from"} ${from || "—"} ${lang === "ar" ? "إلى" : "to"} ${to || "—"}`
      : lang === "ar" ? "حسب فلتر الشاشة" : "as filtered on the screen";
    const capShort = capped
      ? (lang === "ar"
        ? `أول ${printNumber(rows.length, lang, 0)} من ${printNumber(total, lang, 0)}`
        : `first ${printNumber(rows.length, lang, 0)} of ${printNumber(total, lang, 0)}`)
      : "";
    const capNote = capped
      ? (lang === "ar"
        ? `أول ${printNumber(rows.length, lang, 0)} صف من إجمالي ${printNumber(total, lang, 0)} — اضيّق الفترة عشان تطبع الكل`
        : `first ${printNumber(rows.length, lang, 0)} of ${printNumber(total, lang, 0)} rows — narrow the period to print them all`)
      : "";

    const html = renderPrintDocument({
      lang,
      landscape: true,
      company: null,
      title: lang === "ar" ? "سجل التغييرات" : "Audit log",
      // Repeats on every page the table runs onto, with the cap stated on it.
      caption: [
        lang === "ar" ? "سجل التغييرات" : "Audit log",
        `${lang === "ar" ? "الفترة" : "Period"}: ${period}`,
        capShort,
      ].filter(Boolean).join(" — "),
      meta: [
        {
          label: lang === "ar" ? "عدد الصفوف" : "Rows",
          value: capped
            ? `${printNumber(rows.length, lang, 0)} / ${printNumber(total, lang, 0)}`
            : printNumber(total, lang, 0),
        },
        { label: lang === "ar" ? "الفترة" : "Period", value: period },
        ...(capNote ? [{ label: lang === "ar" ? "ملاحظة" : "Note", value: capNote }] : []),
      ],
      columns: [
        { label: lang === "ar" ? "التاريخ" : "When", nowrap: true, width: "34mm" },
        { label: lang === "ar" ? "المستخدم" : "User", width: "32mm" },
        { label: lang === "ar" ? "الإجراء" : "Action", width: "20mm" },
        { label: lang === "ar" ? "السجل" : "Entity", width: "26mm" },
        { label: lang === "ar" ? "الشاشة" : "Screen", width: "34mm" },
        { label: lang === "ar" ? "التغيير" : "Changed" },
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
      "تعذر تجهيز السجل",
      "حصل خطأ أثناء تجهيز سجل التغييرات، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح صفحة سجل التغييرات من القائمة واطبع من هناك.",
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
<a href="/audit-log">الرجوع إلى سجل التغييرات</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
