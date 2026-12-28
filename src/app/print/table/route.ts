import { NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth-helpers";
import {
  printDate,
  printDateTime,
  printInteger,
  printMoney,
  printNumber,
  printText,
  renderPrintDocument,
  type PrintCell,
  type PrintColumn,
  type PrintLang,
} from "@/lib/print-layout";

/**
 * One printer for every list screen.
 *
 * Thirty list pages print by reading the table out of the DOM, which is why a
 * page that scrolls prints a page, a hidden column can slip onto the paper, and
 * the figures are whatever the browser rendered. This route is the alternative:
 * the page hands over the API it already reads, the query string it is showing,
 * and the columns it declares next to its table — and the sheet is built on the
 * server from the same data the screen is showing.
 *
 * The session travels with the request, so the API's own permission, company
 * scope and filters apply; a screen the caller may not open cannot be printed
 * through here. Every refusal and every failure ends on an Arabic page with the
 * way forward, never a blank tab.
 */

type ColumnType = "text" | "money" | "count" | "date" | "datetime";

interface ColumnConfig {
  /** The header as printed. */
  label: string;
  /** A dot path into the row, e.g. "customer.name". */
  key: string;
  align?: "start" | "center" | "end";
  type?: ColumnType;
  width?: string;
  nowrap?: boolean;
  /** A fixed word per stored value, e.g. {"POSTED":"مرحّل"}. */
  labels?: Record<string, string>;
  /** Read these paths, in order, when the first one is empty. */
  fallback?: string | string[];
}

interface TableConfig {
  api: string;
  qs?: string;
  title: string;
  subtitle?: string;
  lang?: PrintLang;
  landscape?: boolean;
  columns: ColumnConfig[];
  /** Sum these keys into a totals row, under their own columns. */
  totalOf?: string[];
  totalLabel?: string;
  signatures?: boolean;
  /** Extra heading fields the page wants on the paper. */
  meta?: { label: string; value: string }[];
}

const MAX_ROWS = 2000;

/** A dot path read off a row, without ever throwing on a missing branch. */
function readPath(row: unknown, path: string): unknown {
  let node: unknown = row;
  for (const part of path.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return null;
}

function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  // A relation that is a list (a customer's companies) prints as its names,
  // separated, never as "[object Object]".
  if (Array.isArray(value)) {
    return value.map((entry) => asText(entry)).filter((text) => text !== "").join("، ");
  }
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    // A relation prints by its name, never by its id.
    for (const key of ["nameAr", "name", "fullNameAr", "fullName", "labelAr", "label", "title"]) {
      if (typeof record[key] === "string" && (record[key] as string).trim() !== "") return record[key] as string;
    }
    return "";
  }
  return "";
}

/** The rows in whatever envelope the API answers with. */
function rowsOf(payload: unknown): { rows: Record<string, unknown>[]; total: number | null } {
  if (Array.isArray(payload)) return { rows: payload as Record<string, unknown>[], total: null };
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    for (const key of ["rows", "items", "data", "results", "entries", "list", "transactions", "records"]) {
      if (Array.isArray(record[key])) {
        return {
          rows: record[key] as Record<string, unknown>[],
          total: asNumber(record.total) ?? asNumber(record.count) ?? null,
        };
      }
    }
  }
  return { rows: [], total: null };
}

/** The filters the screen is showing, as the sheet's caption says them. */
function filterNote(params: URLSearchParams, lang: PrintLang): string {
  const skip = new Set(["page", "pageSize", "limit", "sort", "dir", "order", "print", "lang", "api", "qs", "title", "subtitle", "cols", "landscape", "signatures", "totalOf", "totalLabel", "meta"]);
  const parts: string[] = [];
  for (const [key, value] of params.entries()) {
    if (skip.has(key) || !value) continue;
    parts.push(`${key}=${value}`);
  }
  if (parts.length === 0) return "";
  return `${lang === "ar" ? "الفلاتر" : "Filters"}: ${parts.join(" · ")}`;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const lang: PrintLang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const back = url.searchParams.get("back") || "/";

  const actor = await requireAuth();
  if (!actor) {
    return messagePage(
      lang === "ar" ? "انتهت الجلسة" : "Session ended",
      lang === "ar" ? "انتهت جلستك أو لم تسجل الدخول، فلم تُطبع الورقة." : "Your session ended, so the sheet was not printed.",
      lang === "ar" ? "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى." : "Sign in again, then press print.",
      back,
      401,
    );
  }

  let config: TableConfig;
  try {
    const raw = url.searchParams.get("config") ?? "";
    config = JSON.parse(raw) as TableConfig;
  } catch {
    return messagePage(
      lang === "ar" ? "تعذر تجهيز الورقة" : "Could not prepare the sheet",
      lang === "ar" ? "بيانات الطباعة المرسلة من الصفحة غير مقروءة." : "The page sent a print configuration we could not read.",
      lang === "ar" ? "أعد تحميل الصفحة ثم اضغط زر الطباعة مرة أخرى." : "Reload the page and press print again.",
      back,
      400,
    );
  }

  // Only this app's own APIs, and only by path: a print link must never become a
  // way to fetch another host with the user's session attached.
  if (!config.api || !config.api.startsWith("/api/") || config.api.includes("//")) {
    return messagePage(
      lang === "ar" ? "تعذر تجهيز الورقة" : "Could not prepare the sheet",
      lang === "ar" ? "الصفحة طلبت بيانات من عنوان غير مسموح." : "The page asked for data from an address that is not allowed.",
      lang === "ar" ? "أعد تحميل الصفحة ثم اضغط زر الطباعة مرة أخرى." : "Reload the page and press print again.",
      back,
      400,
    );
  }
  if (!Array.isArray(config.columns) || config.columns.length === 0) {
    return messagePage(
      lang === "ar" ? "تعذر تجهيز الورقة" : "Could not prepare the sheet",
      lang === "ar" ? "الصفحة لم ترسل أي أعمدة لهذه الورقة." : "The page did not send any columns for this sheet.",
      lang === "ar" ? "أعد تحميل الصفحة ثم اضغط زر الطباعة مرة أخرى." : "Reload the page and press print again.",
      back,
      400,
    );
  }

  const cookie = request.headers.get("cookie") ?? "";
  const target = new URL(`${config.api}${config.qs ? `?${config.qs}` : ""}`, url.origin);
  let response: Response;
  try {
    response = await fetch(target.toString(), {
      cache: "no-store",
      headers: cookie ? { cookie } : undefined,
    });
  } catch {
    return messagePage(
      lang === "ar" ? "تعذر تجهيز الورقة" : "Could not prepare the sheet",
      lang === "ar" ? "مافيش رد من السيرفر، فلم تُطبع الورقة." : "The server did not answer, so the sheet was not printed.",
      lang === "ar" ? "أعد المحاولة بعد لحظات." : "Try again in a moment.",
      back,
      502,
    );
  }

  if (!response.ok) {
    const status = response.status;
    const denied = status === 401 || status === 403;
    return messagePage(
      denied
        ? (lang === "ar" ? "ليس لديك صلاحية" : "Not permitted")
        : (lang === "ar" ? "تعذر تجهيز الورقة" : "Could not prepare the sheet"),
      denied
        ? (lang === "ar" ? "ليس لديك صلاحية لطباعة هذه القائمة." : "You do not have permission to print this list.")
        : (lang === "ar" ? "لم نتمكن من قراءة بيانات القائمة، فلم تُطبع الورقة." : "We could not read the list's data, so the sheet was not printed."),
      denied
        ? (lang === "ar" ? "اطلب من المدير العام أن يضيف الصلاحية لدورك، ثم اطبع مرة أخرى." : "Ask the general manager to grant the permission, then print again.")
        : (lang === "ar" ? "أعد المحاولة، ولو تكرر الخطأ افتح الصفحة من القائمة واطبع من هناك." : "Try again; if it repeats, open the page from the menu and print from there."),
      back,
      denied ? status : 502,
    );
  }

  const payload = await response.json().catch(() => null);
  const { rows, total } = rowsOf(payload);

  const columns: PrintColumn[] = config.columns.map((column) => ({
    label: column.label,
    align: column.align ?? (column.type === "money" || column.type === "count" ? "end" : "start"),
    width: column.width,
    nowrap: column.nowrap ?? (column.type === "money" || column.type === "count" || column.type === "date" || column.type === "datetime"),
  }));

  const printed = rows.slice(0, MAX_ROWS).map((row) =>
    config.columns.map((column): PrintCell => {
      const primary = readPath(row, column.key);
      const isBlank = primary === null || primary === undefined || asText(primary) === "";
      const fallbacks = column.fallback === undefined ? [] : Array.isArray(column.fallback) ? column.fallback : [column.fallback];
      const value = isBlank
        ? fallbacks.reduce<unknown>((found, path) => (found === undefined || asText(found) === "" ? readPath(row, path) : found), undefined)
        : primary;
      const align = column.align ?? (column.type === "money" || column.type === "count" ? "end" : "start");
      if (column.labels) {
        const key = asText(value);
        return { text: column.labels[key] ?? key, align };
      }
      switch (column.type) {
        case "money": {
          const n = asNumber(value);
          return { text: n === null ? "—" : printMoney(n, lang), align };
        }
        case "count": {
          const n = asNumber(value);
          return { text: n === null ? "—" : printInteger(n, lang), align };
        }
        case "date": {
          const text = asText(value);
          return { text: text ? printDate(text, lang) : "—", align };
        }
        case "datetime": {
          const text = asText(value);
          return { text: text ? printDateTime(text, lang) : "—", align };
        }
        default:
          return { text: asText(value), align };
      }
    }),
  );

  // A column that is empty on every row is dropped with its header: a printed
  // list carrying five columns of dashes is what makes an accountant stop
  // trusting the paper. A dash and an empty cell both count as nothing.
  const isBlank = (cell: PrintCell) => cell.text.trim() === "" || cell.text.trim() === "—";
  const keep = columns.map((_, index) => printed.some((row) => !isBlank(row[index] ?? { text: "" })));
  const shownColumns = columns.filter((_, index) => keep[index]);
  const shownRows = printed.map((row) => row.filter((_, index) => keep[index]));
  const shownConfig = config.columns.filter((_, index) => keep[index]);

  const totalsKeys = (config.totalOf ?? []).filter(Boolean);
  const totals: PrintCell[] = totalsKeys.length
    ? shownColumns.map((column, index): PrintCell => {
        const config_ = shownConfig[index];
        if (index === 0) {
          return { text: config.totalLabel ?? (lang === "ar" ? "الإجمالي" : "Total"), align: "end", strong: true };
        }
        const sums = totalsKeys.includes(config_.key);
        if (!sums) return { text: "", align: "end" };
        const sum = rows.slice(0, MAX_ROWS).reduce((acc, row) => acc + (asNumber(readPath(row, config_.key)) ?? 0), 0);
        return { text: config_.type === "count" ? printInteger(sum, lang) : printMoney(sum, lang), align: "end", strong: true };
      })
    : [];

  const filters = filterNote(new URLSearchParams(config.qs ?? ""), lang);
  const capNote = total !== null && total > printed.length
    ? (lang === "ar"
      ? `أول ${printNumber(printed.length, lang, 0)} صف من إجمالي ${printNumber(total, lang, 0)} — اضيّق الفترة عشان تطبع الكل`
      : `first ${printNumber(printed.length, lang, 0)} of ${printNumber(total, lang, 0)} rows — narrow the period to print them all`)
    : "";

  const html = renderPrintDocument({
    lang,
    landscape: config.landscape ?? columns.length > 6,
    company: null,
    title: config.title,
    subtitle: config.subtitle,
    caption: [config.title, config.subtitle, filters, capNote].filter(Boolean).join(" — "),
    meta: [
      ...(config.meta ?? []),
      ...(filters ? [{ label: lang === "ar" ? "الفلاتر" : "Filters", value: filters.replace(/^(الفلاتر|Filters):\s*/, "") }] : []),
      { label: lang === "ar" ? "عدد الصفوف" : "Rows", value: total !== null && total > printed.length ? `${printNumber(printed.length, lang, 0)} / ${printNumber(total, lang, 0)}` : printNumber(printed.length, lang, 0) },
      ...(capNote ? [{ label: lang === "ar" ? "ملاحظة" : "Note", value: capNote }] : []),
    ],
    columns: shownColumns,
    rows: shownRows,
    totals,
    emptyText: printText(lang, "common.noData"),
    signatures: config.signatures
      ? (lang === "ar" ? ["المُعِد", "المراجع", "الاعتماد"] : ["Prepared", "Reviewed", "Approved"])
      : undefined,
  });

  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

/** A refusal the person can read, with the way forward on it. */
function messagePage(title: string, message: string, hint: string, back: string, status: number) {
  const safeBack = back.startsWith("/") && !back.startsWith("//") ? back : "/";
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${title}</title>
<style>
body { font-family: "Segoe UI", Tahoma, "Noto Naskh Arabic", sans-serif; background: #f5f8fa; color: #17283a; margin: 0; padding: 40px 20px; }
.box { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #b9c7d1; border-radius: 12px; padding: 24px; }
h1 { font-size: 20px; margin: 0 0 12px; }
p { font-size: 15px; line-height: 1.8; margin: 0 0 10px; }
.hint { color: #4a6076; }
a { display: inline-block; margin-top: 8px; padding: 8px 14px; border-radius: 8px; background: #17476e; color: #fff; text-decoration: none; font-weight: 700; }
</style></head><body><div class="box"><h1>${title}</h1><p>${message}</p><p class="hint">${hint}</p>
<a href="${safeBack}">الرجوع إلى الصفحة</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
