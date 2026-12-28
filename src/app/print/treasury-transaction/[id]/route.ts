import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { printDate, printMoney, renderPrintDocument, type PrintCell } from "@/lib/print-layout";

/**
 * One treasury movement as its own printable sheet.
 *
 * The treasury screen printed a movement by building the sheet in the browser and
 * pushing it into a tab opened after an await — the tab that has no document in
 * it. The movement is a page now, read from the same row the screen shows, with
 * the party resolved from the record itself rather than from what happened to be
 * loaded in the browser.
 *
 * Every refusal and every failure ends on a page in Arabic with the way forward.
 */
/** The three states a treasury movement can be in, in the reader's language. */
const STATUS_LABEL: Record<string, { ar: string; en: string }> = {
  POSTED: { ar: "مرحّل", en: "Posted" },
  PENDING: { ar: "معلّق", en: "Pending" },
  CANCELLED: { ar: "ملغي", en: "Cancelled" },
};

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requirePageAccess("treasury");
    if (!actor) {
      const authed = await requireAuth();
      return authed
        ? messagePage("ليس لديك صلاحية", "ليس لديك صلاحية لعرض حركات الخزينة.", "اطلب من المدير العام أن يضيف صلاحية الخزينة لدورك، ثم اطبع الصفحة مرة أخرى.", 403)
        : messagePage("انتهت الجلسة", "انتهت جلستك أو لم تسجل الدخول.", "سجّل الدخول من جديد ثم اضغط زر الطباعة مرة أخرى.", 401);
    }

    const { id } = await params;
    const url = new URL(request.url);
    const lang: "ar" | "en" = url.searchParams.get("lang") === "en" ? "en" : "ar";

    const tx = await prisma.treasuryTransaction.findUnique({
      where: { id },
      include: {
        company: { select: { name: true, nameAr: true } },
        treasury: { select: { name: true } },
        customer: { select: { name: true } },
        supplier: { select: { name: true } },
        employee: { select: { fullName: true, fullNameAr: true } },
        investor: { select: { name: true } },
        contract: { select: { contractNumber: true } },
        expenseCategory: { select: { name: true } },
      },
    });
    if (!tx) {
      return messagePage("الحركة غير موجودة", "هذه الحركة غير موجودة، أو تم حذفها.", "ارجع لصفحة الخزينة واختر الحركة من القائمة ثم اضغط زر الطباعة.", 404);
    }

    const employeeKind = (kind: string | null | undefined) => {
      if (!kind) return "";
      const map: Record<string, { ar: string; en: string }> = {
        SALARY: { ar: "راتب", en: "Salary" },
        ADVANCE: { ar: "سلفة", en: "Advance" },
        INCENTIVE: { ar: "حافز", en: "Incentive" },
        PENALTY: { ar: "جزاء", en: "Penalty" },
        SETTLEMENT: { ar: "تسوية", en: "Settlement" },
      };
      return map[kind] ? ` - ${map[kind][lang]}` : "";
    };
    const party =
      (tx.employee ? `${tx.employee.fullNameAr || tx.employee.fullName}${employeeKind(tx.employeePaymentKind)}` : "")
      || tx.investor?.name
      || (tx.contract ? (lang === "ar" ? `عقد ${tx.contract.contractNumber}` : `Contract ${tx.contract.contractNumber}`) : "")
      || tx.customer?.name
      || tx.supplier?.name
      || tx.expenseCategory?.name
      || tx.partyType;

    const voucherLabel = lang === "ar"
      ? tx.voucherType === "RECEIPT" ? "إذن استلام نقدية" : tx.voucherType === "PAYMENT" ? "إذن صرف نقدية" : "إذن تحويل"
      : tx.voucherType === "RECEIPT" ? "Cash receipt" : tx.voucherType === "PAYMENT" ? "Cash payment" : "Treasury transfer";

    const rows: PrintCell[][] = [
      [{ text: lang === "ar" ? "الشركة" : "Company", align: "start", strong: true }, { text: tx.company ? (tx.company.nameAr || tx.company.name || "") : "—", align: "start" }],
      [{ text: lang === "ar" ? "الخزينة" : "Treasury", align: "start", strong: true }, { text: tx.treasury?.name ?? "—", align: "start" }],
      [{ text: lang === "ar" ? "التاريخ" : "Date", align: "start", strong: true }, { text: printDate(tx.transactionDate, lang), align: "start" }],
      [{ text: lang === "ar" ? "الطرف" : "Party", align: "start", strong: true }, { text: party || "—", align: "start" }],
      [{ text: lang === "ar" ? "المبلغ" : "Amount", align: "start", strong: true }, { text: printMoney(tx.amount, lang), align: "start" }],
      [{ text: lang === "ar" ? "البيان" : "Description", align: "start", strong: true }, { text: tx.description || "—", align: "start" }],
      [{ text: lang === "ar" ? "الحالة" : "Status", align: "start", strong: true }, { text: STATUS_LABEL[tx.status]?.[lang] ?? tx.status, align: "start" }],
    ];

    const html = renderPrintDocument({
      lang,
      company: null,
      title: `${voucherLabel} ${tx.voucherNumber}`.trim(),
      subtitle: tx.company ? (tx.company.nameAr || tx.company.name || "") : "",
      meta: [
        { label: lang === "ar" ? "رقم السند" : "Voucher", value: tx.voucherNumber },
        { label: lang === "ar" ? "الاتجاه" : "Direction", value: tx.direction === "IN" ? (lang === "ar" ? "وارد" : "In") : (lang === "ar" ? "صادر" : "Out") },
      ],
      columns: [
        { label: lang === "ar" ? "البند" : "Field", width: "40mm" },
        { label: lang === "ar" ? "القيمة" : "Value" },
      ],
      rows,
      signatures: [
        lang === "ar" ? "المستلم" : "Received by",
        lang === "ar" ? "المحاسب" : "Accountant",
        lang === "ar" ? "المدير" : "Manager",
      ],
      emptyText: "",
    });

    return new NextResponse(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
    });
  } catch {
    return messagePage(
      "تعذر تجهيز الحركة",
      "حصل خطأ أثناء تجهيز ورقة الحركة، فلم تُطبع الورقة.",
      "أعد المحاولة، ولو تكرر الخطأ افتح صفحة الخزينة من القائمة واطبع من هناك.",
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
<a href="/treasury">الرجوع إلى الخزينة</a></div></body></html>`;
  return new NextResponse(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}
