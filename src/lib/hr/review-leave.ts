import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { notifyLeaveReviewed } from "@/lib/hr/hr-notifications";
import { hasSufficientBalance } from "@/lib/hr/leave-engine";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Which balance an approved leave draws on, and what to call it in Arabic.
 *
 * Shared with the route and the window, so the sentence the accountant reads and
 * the column the days come off cannot drift apart.
 */
export const LEAVE_BALANCE_BY_CATEGORY: Record<
  string,
  { field: "annualLeaveBalance" | "sickLeaveBalance" | "emergencyLeaveBalance"; label: string }
> = {
  ANNUAL: { field: "annualLeaveBalance", label: "السنوية" },
  SICK: { field: "sickLeaveBalance", label: "المرضية" },
  EMERGENCY: { field: "emergencyLeaveBalance", label: "الطارئة" },
};

/**
 * Approve or reject a leave request.
 *
 * Approving takes days off the employee's balance — the one number that decides
 * what his leave is worth later. It refuses when the balance cannot cover the
 * days instead of pushing the number below zero.
 *
 * It lives here so the window can run the same approval inside a transaction it
 * throws away and show the balance before and after, with the employee's name and
 * the days, before the days are taken.
 */
export type ReviewLeaveInput = {
  id: string;
  action: "approve" | "reject";
  actorId: string;
  rejectReason?: string | null;
  client?: typeof prisma;
};

export type ReviewedLeave = {
  id: string;
  status: string;
  employeeName: string;
  employeeCode: string | null;
  category: string;
  categoryLabel: string | null;
  days: number;
  startDate: string;
  endDate: string;
  balanceField: "annualLeaveBalance" | "sickLeaveBalance" | "emergencyLeaveBalance" | null;
  balanceBefore: number | null;
  balanceAfter: number | null;
  /** The stored row, so the route answers with exactly what it answered before. */
  record: Record<string, unknown>;
};

export async function reviewLeave(input: ReviewLeaveInput): Promise<ReviewedLeave> {
  const approved = input.action === "approve";

  const runOn = async (db: AuditTx): Promise<ReviewedLeave> => {
    const leaveRequest = await db.leaveRequest.findUnique({
      where: { id: input.id },
      include: {
        Employee: {
          select: {
            id: true,
            userId: true,
            fullName: true,
            fullNameAr: true,
            code: true,
            companyId: true,
            annualLeaveBalance: true,
            sickLeaveBalance: true,
            emergencyLeaveBalance: true,
          },
        },
      },
    });
    if (!leaveRequest || leaveRequest.status !== "PENDING") {
      throw new AccountingError("طلب الإجازة غير موجود أو تمت مراجعته بالفعل", "LEAVE_NOT_PENDING", 400);
    }

    const drawn = LEAVE_BALANCE_BY_CATEGORY[leaveRequest.category];
    const balanceBefore = drawn ? Number(leaveRequest.Employee[drawn.field] ?? 0) : null;
    const requestedDays = Number(leaveRequest.daysCount);

    if (approved && drawn) {
      const balance = { opening: balanceBefore ?? 0, used: 0, pending: 0, adjustment: 0 };
      const check = hasSufficientBalance(balance, requestedDays);
      if (!check.sufficient) {
        throw new AccountingError(
          `رصيد الإجازات ${drawn.label} المتبقي ${check.remaining} يوم والطلب ${requestedDays} يوم — النقص ${check.shortage} يوم.`,
          "INSUFFICIENT_LEAVE_BALANCE",
          409,
        );
      }
    }

    const updated = await db.leaveRequest.update({
      where: { id: input.id },
      data: {
        status: approved ? "APPROVED" : "REJECTED",
        approvedBy: input.actorId,
        approvedAt: new Date(),
        rejectReason: approved ? null : (input.rejectReason || null),
      },
    });

    if (approved && drawn) {
      await db.employee.update({
        where: { id: leaveRequest.employeeId },
        data: { [drawn.field]: { decrement: leaveRequest.daysCount } },
      });
    }

    if (leaveRequest.Employee.userId) {
      notifyLeaveReviewed({
        employeeUserId: leaveRequest.Employee.userId,
        employeeName: leaveRequest.Employee.fullNameAr || leaveRequest.Employee.fullName,
        approved,
        leaveType: leaveRequest.category,
        reviewerId: input.actorId,
      }).catch(() => {});
    }

    await db.approvalLog.create({
      data: {
        userId: input.actorId,
        action: approved ? "APPROVE_LEAVE" : "REJECT_LEAVE",
        entityType: "LeaveRequest",
        entityId: input.id,
        notes: input.rejectReason || null,
      },
    });

    return {
      id: updated.id,
      status: updated.status,
      employeeName: leaveRequest.Employee.fullNameAr || leaveRequest.Employee.fullName,
      employeeCode: leaveRequest.Employee.code ?? null,
      category: leaveRequest.category,
      categoryLabel: drawn?.label ?? null,
      days: requestedDays,
      startDate: new Date(leaveRequest.startDate).toISOString(),
      endDate: new Date(leaveRequest.endDate).toISOString(),
      balanceField: drawn?.field ?? null,
      balanceBefore,
      balanceAfter: drawn && approved ? Number(((balanceBefore ?? 0) - requestedDays).toFixed(2)) : balanceBefore,
      record: updated as unknown as Record<string, unknown>,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 20000 });
}
