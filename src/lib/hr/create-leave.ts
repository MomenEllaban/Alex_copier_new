import { prisma } from "@/lib/prisma";
import type { LeaveTypeCategory, Prisma } from "@/generated/prisma/client";

/**
 * كتابة طلب إجازة: الحاجة الوحيدة اللي بتعمل الطلب.
 *
 * The request used to be written inline in the route, and the window that asks
 * before it is written read the employee and re-decided the period, the day count
 * and the overlap itself. That is a second implementation of the same rules: the
 * window could say «الطلب هيتسجل» and the save could refuse it. Now the route and
 * the preview call this, so what the window shows is the row the save writes.
 */
export class LeaveRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = "LeaveRequestError";
  }
}

export type CreateLeaveRequestInput = {
  employeeId: string;
  category?: LeaveTypeCategory | string | null;
  startDate: Date;
  endDate: Date;
  reason?: string | null;
  client?: typeof prisma;
};

/** Days counted the way the request counts them: both ends included. */
export function countLeaveDays(startDate: Date, endDate: Date): number {
  return Math.ceil(Math.abs(endDate.getTime() - startDate.getTime()) / (1000 * 60 * 60 * 24)) + 1;
}

/** The row as the route reads it: the employee's name travels with the request. */
export type CreatedLeaveRequest = Prisma.LeaveRequestGetPayload<{
  include: { Employee: { select: { id: true; fullName: true; fullNameAr: true; userId: true } } };
}>;

export async function createLeaveRequest(input: CreateLeaveRequestInput): Promise<CreatedLeaveRequest> {
  const client = input.client ?? prisma;
  const { employeeId, startDate, endDate } = input;

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    throw new LeaveRequestError("تاريخ بداية أو نهاية الإجازة غير صالح", "INVALID_DATES");
  }

  const daysCount = countLeaveDays(startDate, endDate);

  // A period already booked (waiting or approved) refuses the new request: two
  // requests over the same days would take the balance twice.
  const overlapping = await client.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ["PENDING", "APPROVED"] },
      OR: [{ startDate: { lte: endDate }, endDate: { gte: startDate } }],
    },
    select: { id: true },
  });
  if (overlapping) {
    throw new LeaveRequestError("يوجد طلب إجازة متداخل مع هذه الفترة", "OVERLAPPING_LEAVE");
  }

  return client.leaveRequest.create({
    data: {
      employeeId,
      category: (input.category || "ANNUAL") as LeaveTypeCategory,
      startDate,
      endDate,
      daysCount,
      reason: input.reason || "",
      status: "PENDING",
    },
    include: {
      Employee: { select: { id: true, fullName: true, fullNameAr: true, userId: true } },
    },
  }) as Promise<CreatedLeaveRequest>;
}
