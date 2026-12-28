import { previewInRollback } from "@/lib/preview";
import { recordAttendance, type RecordAttendanceInput } from "@/lib/hr/record-attendance";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What writing a day of attendance will do, before it does it.
 *
 * The row replaces whatever that day already carried — the machine's punch or an
 * earlier manual entry. The window runs the same write inside a transaction it
 * throws away and shows the hours and the late minutes before and after, so an
 * override is never silent.
 */
export async function previewRecordAttendance(input: RecordAttendanceInput): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await recordAttendance({ ...input, client: tx as never });
    const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100;
    const previous = result.previous;

    return {
      kind: previous ? "تعديل حضور يوم مسجل" : "تسجيل حضور",
      reference: result.employeeCode ?? undefined,
      party: { label: "الموظف", name: result.employeeName },
      amounts: [
        { label: "الساعات المسجلة", value: hours(result.written.workedMinutes), format: "money", emphasis: true },
        { label: "دقايق التأخير", value: result.written.lateMinutes, format: "count" },
      ],
      effects: [
        {
          label: "حالة اليوم",
          before: previous?.status ?? "مفيش تسجيل",
          after: result.written.status,
          note: previous ? "اليوم كان مسجل بالفعل، والتسجيل اليدوي بيستبدل اللي قبله" : "اليوم مش مسجل، فالسطر ده هو الأول",
        },
        {
          label: "ساعات العمل",
          before: previous ? hours(previous.workedMinutes) : "—",
          after: hours(result.written.workedMinutes),
          format: "money",
        },
        {
          label: "دقايق التأخير",
          before: previous ? previous.lateMinutes : "—",
          after: result.written.lateMinutes,
          format: "count",
        },
        {
          label: "التاريخ",
          before: "—",
          after: formatEgyptDateDDMMYYYY(new Date(result.date)),
        },
      ],
      warnings: previous
        ? ["الاستبدال بيتسجل كتعديل يدوي بسبب مكتوب — والتسجيل القديم بيتوه من اليوم ده."]
        : [],
    };
  });
}
