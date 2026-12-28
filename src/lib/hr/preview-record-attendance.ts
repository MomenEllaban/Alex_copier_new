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
/** The enum as the accountant reads it. */
function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    PRESENT: "حاضر",
    ABSENT: "غائب",
    LATE: "متأخر",
    EARLY_LEAVE: "خروج مبكر",
    HALF_DAY: "نصف يوم",
    ON_LEAVE: "في إجازة",
  };
  return labels[status] ?? status;
}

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
        { label: "الساعات المسجلة", value: hours(result.written.workedMinutes), format: "hours", emphasis: true },
        { label: "دقايق التأخير", value: result.written.lateMinutes, format: "count" },
      ],
      effects: [
        {
          label: "حالة اليوم",
          before: previous ? statusLabel(previous.status) : "مفيش تسجيل",
          // The enum used to reach the window raw: «مفيش تسجيل ← PRESENT».
          after: statusLabel(result.written.status),
          note: previous ? "اليوم كان مسجل بالفعل، والتسجيل اليدوي بيستبدل اللي قبله" : "اليوم مش مسجل، فالسطر ده هو الأول",
        },
        {
          label: "ساعات العمل",
          before: previous ? hours(previous.workedMinutes) : "—",
          after: hours(result.written.workedMinutes),
          format: "hours",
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
