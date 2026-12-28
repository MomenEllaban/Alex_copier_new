import { previewInRollback } from "@/lib/preview";
import { postManualEntry, type ManualEntryLine } from "@/lib/accounting/manual-entry-service";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What a manual journal entry will write, before it writes it.
 *
 * A manual entry is the one document with nothing behind it, so the window shows
 * the whole thing: every line with its account, both totals, the date and the
 * reason. And it says out loud that the entry can never be edited or deleted —
 * a mistake is fixed by a second entry, never by rewriting this one.
 */
export async function previewManualEntry(input: {
  companyId: string;
  actorId: string;
  date: Date;
  reason: string;
  lines: ManualEntryLine[];
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await postManualEntry({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    return {
      kind: "قيد تسوية يدوي",
      reference: result.entryNumber,
      party: { label: "الشركة", name: result.companyName },
      amounts: [
        { label: "مدين", value: money(result.totalDebit), format: "money", emphasis: true },
        { label: "دائن", value: money(result.totalCredit), format: "money" },
      ],
      effects: [
        {
          label: "رقم القيد",
          before: "—",
          after: result.entryNumber,
          note: "بيتاخد من مسلسل اليومية وقت الحفظ",
        },
        {
          label: "التاريخ",
          before: "—",
          after: formatEgyptDateDDMMYYYY(new Date(result.entryDate)),
        },
        {
          label: "سبب القيد",
          before: "—",
          after: input.reason,
          note: "السبب بيتسجل في وصف القيد وفي سجل التغييرات",
        },
        {
          label: "عدد الأسطر",
          before: "—",
          after: result.lines.length,
          format: "count",
          note: "المدين والدائن متساويين، والقيد بيتحفظ زي ما هو",
        },
      ],
      journal: {
        label: `القيد ${result.entryNumber}`,
        lines: result.lines.map((line) => ({
          account: `${line.code} ${line.name}`.trim(),
          debit: money(line.debit),
          credit: money(line.credit),
        })),
        total: money(result.totalDebit),
      },
      warnings: [
        "القيد اليدوي ما بيتعدلش وما بيتمسحش — الغلط بيتصلح بقيد تاني، عشان اليومية تفضل حكاية مش تعديل.",
      ],
    };
  });
}
