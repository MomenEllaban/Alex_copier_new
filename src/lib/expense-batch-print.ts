/**
 * ورقة واحدة لعملية صرف مصروفات بعدة سطور.
 *
 * One save writes one voucher per line. Each line still prints its own voucher;
 * this sheet is the operation itself — every line, the total, and the box the
 * money left — so an accountant filing the batch has one paper that matches the
 * one save, not several that look unrelated.
 */
export type ExpenseBatchPrintLine = {
  category: string;
  description: string;
  amount: number;
  voucherNumber?: string | null;
};

export type ExpenseBatchPrintInput = {
  lang: "ar" | "en";
  batchId: string;
  date: Date | string;
  company: { name?: string | null; nameAr?: string | null; phone?: string | null; taxNumber?: string | null; address?: string | null } | null;
  treasuryName: string;
  lines: ExpenseBatchPrintLine[];
  createdByName?: string | null;
};

const LABELS = {
  ar: {
    title: "سند صرف نقدية — دفعة مصروفات",
    batch: "مرجع الدفعة",
    date: "التاريخ",
    company: "الشركة",
    treasury: "الخزينة",
    lines: "عدد السطور",
    total: "الإجمالي",
    category: "البند",
    description: "البيان",
    amount: "المبلغ",
    voucher: "السند",
    createdBy: "المسجّل",
    currency: "ج.م",
    signatures: ["المحاسب", "المدير المالي", "المستلم"],
    note: "كل سطر في الدفعة له سند صرف وقيد يومية خاص به، والمرجع أعلاه يربطهم كعملية واحدة.",
  },
  en: {
    title: "Cash payment voucher — expense batch",
    batch: "Batch reference",
    date: "Date",
    company: "Company",
    treasury: "Treasury",
    lines: "Lines",
    total: "Total",
    category: "Category",
    description: "Description",
    amount: "Amount",
    voucher: "Voucher",
    createdBy: "Recorded by",
    currency: "EGP",
    signatures: ["Accountant", "Finance manager", "Received by"],
    note: "Each line of the batch has its own payment voucher and journal entry; the reference above ties them into one operation.",
  },
} as const;

function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function money(value: number): string {
  return new Intl.NumberFormat("en-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Math.round((Number(value) || 0) * 100) / 100,
  );
}

function dateText(value: Date | string, lang: "ar" | "en"): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(lang === "ar" ? "ar-EG" : "en-GB", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Africa/Cairo",
  }).format(date);
}

export function renderExpenseBatchHtml(input: ExpenseBatchPrintInput): string {
  const L = LABELS[input.lang];
  const dir = input.lang === "ar" ? "rtl" : "ltr";
  const total = Math.round(input.lines.reduce((sum, line) => sum + (Number(line.amount) || 0), 0) * 100) / 100;
  const companyName =
    (input.lang === "ar" ? input.company?.nameAr : input.company?.name) || input.company?.name || "";

  const meta = [
    [L.batch, input.batchId],
    [L.date, dateText(input.date, input.lang)],
    [L.company, companyName],
    [L.treasury, input.treasuryName],
    [L.lines, String(input.lines.length)],
    [L.createdBy, input.createdByName ?? ""],
  ]
    .map(
      ([label, value]) =>
        `<div class="f"><span class="fl">${esc(label)}</span><span class="fv">${esc(value)}</span></div>`,
    )
    .join("");

  const rows = input.lines
    .map(
      (line, index) => `<tr>
        <td class="num">${index + 1}</td>
        <td>${esc(line.category)}</td>
        <td>${esc(line.description)}</td>
        <td class="num">${esc(line.voucherNumber ?? "—")}</td>
        <td class="num">${money(line.amount)}</td>
      </tr>`,
    )
    .join("");

  const signatures = L.signatures
    .map((label) => `<div class="sign"><div class="sign-line"></div><div class="sign-label">${esc(label)}</div></div>`)
    .join("");

  return `<!doctype html><html lang="${input.lang}" dir="${dir}"><head><meta charset="utf-8">
<title>${esc(L.title)} — ${esc(input.batchId)}</title>
<style>
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-arabic.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0600-06FF, U+0750-077F, U+FB50-FDFF, U+FE70-FEFC, U+200C-200E, U+2010-2011; }
@font-face { font-family: "Cairo Print"; src: url("/fonts/cairo-latin.woff2") format("woff2"); font-weight: 400 700; font-display: block; unicode-range: U+0000-00FF, U+2000-206F, U+20AC; }
* { box-sizing: border-box; }
@page { size: A4 portrait; margin: 12mm; }
html, body { margin: 0; padding: 0; background: #fff; color: #000; }
body { font-family: "Cairo Print", "Segoe UI", Tahoma, Arial, sans-serif; font-size: 11pt; }
.sheet { width: 100%; margin: 0 auto; }
.co { border-bottom: 2px solid #000; padding-bottom: 2.5mm; }
.co-name { font-size: 15pt; font-weight: 700; line-height: 1.3; overflow-wrap: anywhere; }
.co-line { font-size: 9pt; color: #333; overflow-wrap: anywhere; }
.head { display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; margin: 3mm 0 4mm; }
.title { font-size: 17pt; font-weight: 700; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 6mm; border: 1.5px solid #000; padding: 5mm; }
.f { display: flex; gap: 2mm; align-items: baseline; min-width: 0; }
.fl { font-size: 9pt; color: #444; white-space: nowrap; }
.fl::after { content: ":"; }
.fv { font-weight: 600; border-bottom: 1px dotted #666; flex: 1; padding-bottom: 0.5mm; min-height: 4mm; overflow-wrap: anywhere; }
table { width: 100%; border-collapse: collapse; margin-top: 5mm; }
th, td { border: 1px solid #000; padding: 1.8mm 2mm; font-size: 10pt; text-align: start; }
th { background: #eee; font-weight: 700; }
td.num, th.num { text-align: end; white-space: nowrap; }
tfoot td { font-weight: 700; background: #f7f7f7; }
.note { margin-top: 4mm; font-size: 8.5pt; color: #333; }
.signs { display: flex; justify-content: space-between; gap: 8mm; margin-top: 14mm; }
.sign { flex: 1; text-align: center; }
.sign-line { border-bottom: 1px solid #000; height: 10mm; }
.sign-label { font-size: 9pt; margin-top: 1.5mm; }
</style></head><body><div class="sheet">
  <div class="co">
    <div class="co-name">${esc(companyName)}</div>
    ${input.company?.address ? `<div class="co-line">${esc(input.company.address)}</div>` : ""}
    ${input.company?.phone ? `<div class="co-line">${esc(input.company.phone)}</div>` : ""}
  </div>
  <div class="head"><div class="title">${esc(L.title)}</div></div>
  <div class="grid">${meta}</div>
  <table>
    <thead><tr>
      <th class="num">#</th><th>${esc(L.category)}</th><th>${esc(L.description)}</th>
      <th class="num">${esc(L.voucher)}</th><th class="num">${esc(L.amount)}</th>
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
      <td colspan="4">${esc(L.total)}</td>
      <td class="num">${money(total)} ${esc(L.currency)}</td>
    </tr></tfoot>
  </table>
  <p class="note">${esc(L.note)}</p>
  <div class="signs">${signatures}</div>
</div></body></html>`;
}
