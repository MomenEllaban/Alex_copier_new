import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";

/**
 * Write one day of attendance for an employee.
 *
 * The row is an upsert: a manual entry overrides whatever the machine or an
 * earlier entry left on that day. That is why the day that was already there is
 * read first and returned — the window shows the hours and the late minutes it is
 * about to replace, not just the ones it writes.
 */
export type RecordAttendanceInput = {
  employeeId: string;
  date: Date;
  inAt: Date | null;
  outAt: Date | null;
  workedMinutes: number | undefined;
  lateMinutes: number | null;
  status: string;
  notes: string | null;
  client?: typeof prisma;
};

export type AttendanceDay = {
  status: string;
  firstIn: string | null;
  lastOut: string | null;
  workedMinutes: number;
  lateMinutes: number;
};

export type RecordedAttendance = {
  record: Record<string, unknown>;
  employeeName: string;
  employeeCode: string | null;
  date: string;
  written: AttendanceDay;
  previous: AttendanceDay | null;
};

export async function recordAttendance(input: RecordAttendanceInput): Promise<RecordedAttendance> {
  const runOn = async (db: AuditTx): Promise<RecordedAttendance> => {
    const existing = await db.dailyAttendanceRecord.findUnique({
      where: { employeeId_date: { employeeId: input.employeeId, date: input.date } },
      select: { status: true, firstIn: true, lastOut: true, workedMinutes: true, lateMinutes: true },
    });

    const record = await (db as unknown as typeof prisma).dailyAttendanceRecord.upsert({
      where: { employeeId_date: { employeeId: input.employeeId, date: input.date } },
      update: {
        // A non-working day clears whatever times the row carried before.
        firstIn: input.inAt,
        lastOut: input.outAt,
        ...(input.workedMinutes !== undefined ? { workedMinutes: input.workedMinutes } : {}),
        ...(input.lateMinutes !== null ? { lateMinutes: input.lateMinutes } : {}),
        status: input.status as never,
        isManual: true,
        notes: input.notes,
      },
      create: {
        employeeId: input.employeeId,
        date: input.date,
        firstIn: input.inAt,
        lastOut: input.outAt,
        workedMinutes: input.workedMinutes ?? 0,
        lateMinutes: input.lateMinutes ?? 0,
        status: input.status as never,
        isManual: true,
        notes: input.notes,
      },
      include: {
        Employee: { select: { id: true, code: true, fullName: true, fullNameAr: true } },
      },
    });

    return {
      record: record as unknown as Record<string, unknown>,
      // The include is part of the write, but a caller that returns a bare row
      // must not break the save: the name is for the window, not for the record.
      employeeName: record.Employee?.fullNameAr || record.Employee?.fullName || "",
      employeeCode: record.Employee?.code ?? null,
      date: input.date.toISOString(),
      written: {
        status: record.status,
        firstIn: record.firstIn ? new Date(record.firstIn).toISOString() : null,
        lastOut: record.lastOut ? new Date(record.lastOut).toISOString() : null,
        workedMinutes: Number(record.workedMinutes ?? 0),
        lateMinutes: Number(record.lateMinutes ?? 0),
      },
      previous: existing
        ? {
            status: existing.status,
            firstIn: existing.firstIn ? new Date(existing.firstIn).toISOString() : null,
            lastOut: existing.lastOut ? new Date(existing.lastOut).toISOString() : null,
            workedMinutes: Number(existing.workedMinutes ?? 0),
            lateMinutes: Number(existing.lateMinutes ?? 0),
          }
        : null,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 20000 });
}
