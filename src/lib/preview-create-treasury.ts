import { previewInRollback } from "@/lib/preview";
import { createTreasury, type CreateTreasuryInput } from "@/lib/create-treasury";
import { formatNumberAr } from "@/lib/format-number";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What opening a treasury box will do, before it does it.
 *
 * The box used to open with the balance typed onto the card and no voucher; it
 * now opens empty and the opening balance arrives as a receipt with its own
 * entry. That is a movement of cash, so the accountant sees the voucher, the two
 * accounts and the balance the box will read before the box exists.
 */
export async function previewCreateTreasury(input: CreateTreasuryInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const created = await createTreasury({ ...input, client: tx as never });
    const money = input.openingBalance;
    // «الشركة المختارة» says nothing: the line names the company whose chart the
    // entry lands in, because that is the thing the accountant is checking.
    const company = input.companyId
      ? await (tx as unknown as {
          company: { findUnique: (a: unknown) => Promise<{ name?: string | null; nameAr?: string | null } | null> };
        }).company.findUnique({ where: { id: input.companyId }, select: { name: true, nameAr: true } })
      : null;
    const companyLabel = input.companyId
      ? (company?.nameAr || company?.name || "الشركة المختارة")
      : "بدون شركة";

    return {
      kind: "خزينة جديدة",
      // The code is minted per request (type + a slice of the clock + two random
      // characters), so the number this card prints is not the one the save will
      // keep: the save is a second request and mints its own. The card says so
      // instead of promising a code that changes a second later.
      reference: created.code,
      referenceIsAllocated: true,
      party: { label: "الخزينة", name: input.name },
      amounts: [
        { label: "الرصيد الافتتاحي", value: money, emphasis: true },
        { label: "رصيد الخزينة بعد الحفظ", value: money },
      ],
      effects: [
        {
          label: "الخزينة",
          before: "—",
          after: input.name,
          note: "بتفتح فاضية، والفلوس بتدخلها بسند قبض — مش رقم مكتوب على الكارت",
        },
        {
          label: "سند القبض اللي بيتسجل",
          before: "—",
          after: money > 0 ? "سند قبض رصيد افتتاحي" : "مفيش — الرصيد الافتتاحي صفر",
        },
        {
          label: "القيد",
          before: "—",
          after: money > 0 ? "1002 الخزينة مدين / 3900 أرصدة افتتاحية دائن" : "مفيش قيد",
        },
        {
          label: "الشركة",
          before: "—",
          after: companyLabel,
        },
      ],
      warnings:
        money > 0 && !input.companyId
          ? ["الرصيد الافتتاحي محتاج شركة — القيد بيتسجل في دليل حساباتها."]
          : [],
      journal:
        money > 0
          ? {
              label: "القيد اللي هيتسجل",
              lines: [
                { account: "1002 الخزينة / البنك", debit: money, credit: 0 },
                { account: "3900 أرصدة افتتاحية", debit: 0, credit: money },
              ],
              total: money,
            }
          : null,
    };
  });
}
