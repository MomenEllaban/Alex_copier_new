import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تسجيل الحضور اليدوي بيعرض اليوم اللي بيستبدله قبل ما يتحفظ.
 *
 * A manual entry is an upsert: it replaces whatever that day already carried —
 * the machine's punch or an earlier entry. The form saved straight through, so an
 * override of eight recorded hours looked like a first record. The window now runs
 * the same write inside a transaction it throws away and shows the hours and the
 * late minutes before and after.
 */
const service = readFileSync("src/lib/hr/record-attendance.ts", "utf8");
const preview = readFileSync("src/lib/hr/preview-record-attendance.ts", "utf8");
const route = readFileSync("src/app/api/hr/attendance/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/attendance/page.tsx", "utf8");

describe("a manual attendance record", () => {
  it("asks the server for the day before it saves", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewRecordAttendance(draft)");
    expect(page).toContain("preview: true");
    expect(page).toContain("setAttendancePreview");
  });

  it("runs the save's own write inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("recordAttendance({ ...input, client: tx as never })");
    expect(route).toContain("recordAttendance(draft)");
  });

  it("reads the day that was already there, not only the one it writes", () => {
    expect(service).toContain("dailyAttendanceRecord.findUnique");
    expect(service).toContain("previous");
    expect(preview).toContain("اليوم كان مسجل بالفعل");
  });

  it("shows hours and late minutes before and after", () => {
    expect(preview).toContain("ساعات العمل");
    expect(preview).toContain("دقايق التأخير");
    expect(preview).toContain("previous.workedMinutes");
  });
});

describe("the attendance window", () => {
  it("prints hours as hours, not as money", () => {
    // «الساعات المسجلة 8.00 ج.م» — a day of work read as a cash figure.
    const preview = readFileSync("src/lib/hr/preview-record-attendance.ts", "utf8");
    expect(preview).toContain('label: "الساعات المسجلة", value: hours(result.written.workedMinutes), format: "hours"');
    const dialog = readFileSync("src/components/ImpactPreviewDialog.tsx", "utf8");
    expect(dialog).toContain('format?: "money" | "count" | "hours"');
    expect(dialog).toContain("ساعة");
  });

  it("prints the status in Arabic, not as the enum", () => {
    // «مفيش تسجيل ← PRESENT» — the column value leaked to the accountant.
    const preview = readFileSync("src/lib/hr/preview-record-attendance.ts", "utf8");
    expect(preview).toContain("function statusLabel(status: string)");
    expect(preview).toContain("after: statusLabel(result.written.status)");
    expect(preview).toContain('PRESENT: "حاضر"');
  });
});
