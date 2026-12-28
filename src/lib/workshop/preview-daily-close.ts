import { previewInRollback } from "@/lib/preview";
import { closeWorkshopDay } from "@/lib/workshop/daily-close-service";
import { WORKSHOP_CASH_CODE } from "@/lib/workshop-ledger";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What closing a workshop day will do, before it does it.
 *
 * Closing hands the cash that is left to a real treasury: a receipt voucher in
 * that treasury, a transfer entry from the workshop cash account to the company's
 * cash account, and the day written as closed with its balances and variance. The
 * window runs the same close inside a transaction it throws away, so the treasury,
 * the amount and the entry it shows are the ones the save writes.
 */
export async function previewDailyClose(input: {
  companyId: string;
  actorId: string;
  bookId: string;
  bookDate: Date | null;
  bookBalance: number;
  actualBalance: number;
  variance: number;
  varianceType: string;
  varianceNote: string;
  handoverTo: string;
  handoverNote: string;
  handoverTreasuryId: string;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await closeWorkshopDay({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;
    const varianceWord =
      result.varianceType === "MATCH"
        ? "مطابق"
        : result.varianceType === "SURPLUS"
          ? "زيادة"
          : "عجز";

    const effects = [
      {
        label: "رصيد الدفاتر",
        before: money(result.bookBalance),
        after: 0,
        format: "money" as const,
        note: "الفلوس اللي فضلت في خزنة الورشة بعد التأكيدات",
      },
      {
        label: "الجرد الفعلي",
        before: "—",
        after: money(result.actualBalance),
        format: "money" as const,
      },
      {
        label: "الفرق",
        before: "—",
        after: `${varianceWord} ${money(Math.abs(result.variance))}`,
        note: result.varianceType === "MATCH" ? "مفيش فرق" : "الفرق مكتوب معاه سببه في اليوم",
      },
      {
        label: "التسليم",
        before: "خزنة الورشة",
        after: result.receivingTreasuryName ?? "—",
        note: "سند استلام بيتسجل في الخزينة المستلمة، والقيد بيطلع معاه",
      },
      {
        label: "قيد التسليم",
        before: "—",
        after: money(result.bookBalance) > 0 ? "بيتسجل مع سند الاستلام" : "مفيش مبلغ يتسلم",
        note: `مدين خزينة الشركة / دائن ${WORKSHOP_CASH_CODE} خزنة الورشة — تحويل بس، مش إيراد جديد`,
      },
      {
        label: "اليوم",
        before: input.bookDate ? formatEgyptDateDDMMYYYY(input.bookDate) : "—",
        after: "مقفول",
        note: "بعد الإقفال مينفعش تضيف حركة إلا لو فتحت اليوم تاني",
      },
    ];

    return {
      kind: "تقفيل يوم ورشة",
      reference: input.handoverTo,
      party: result.receivingTreasuryName ? { label: "الخزينة المستلمة", name: result.receivingTreasuryName } : null,
      amounts: [
        { label: "المبلغ المسلّم", value: money(result.bookBalance), format: "money", emphasis: true },
        { label: "الفرق", value: money(result.variance), format: "money" },
      ],
      effects,
      // The transfer the close posts, on the amount the save just computed: the
      // income and expense were booked at confirmation, so this is the move only.
      journal:
        money(result.bookBalance) > 0
          ? {
              label: "قيد التسليم",
              lines: [
                { account: "خزينة الشركة", debit: money(result.bookBalance), credit: 0 },
                { account: `${WORKSHOP_CASH_CODE} خزنة الورشة`, debit: 0, credit: money(result.bookBalance) },
              ],
              total: money(result.bookBalance),
            }
          : null,
      warnings: [
        "الإقفال بيسلّم فلوس حقيقية لخزينة الشركة — راجع الجرد الفعلي قبل ما تضغط.",
        "الإيراد والمصروف اتسجلوا وقت تأكيد كل حركة، فقيد التسليم تحويل مش إيراد جديد.",
      ],
    };
  });
}
