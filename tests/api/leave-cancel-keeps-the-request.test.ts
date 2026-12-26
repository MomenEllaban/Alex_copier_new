import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * T6 — «إلغاء الإجازة» gave the days back but erased the request: the month's
 * leave total dropped to zero and nothing in the log said a leave had been
 * cancelled. The row now stays as «ملغاة» with the reason and the date.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    employee: { update: vi.fn(async () => ({})) },
    leaveRequest: { update: vi.fn(async () => ({})), delete: vi.fn(async () => ({})) },
    approvalLog: { create: vi.fn(async () => ({})) },
  };
  return {
    tx,
    prisma: {
      leaveRequest: { findUnique: vi.fn() },
      employee: { update: vi.fn() },
      approvalLog: { create: vi.fn() },
    },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({ requireAction: mocks.requireAction, requireAuth: mocks.requireAuth }));
vi.mock("@/lib/audit", () => ({
  auditTransaction: (fn: (t: unknown) => unknown) => fn(mocks.tx),
  auditEntryDeletion: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/api-errors", () => ({
  withApiErrors: (handler: (...args: never[]) => unknown) => handler,
  authFailure: (authed: unknown) => Response.json({ code: authed ? "FORBIDDEN" : "UNAUTHORIZED" }, { status: authed ? 403 : 401 }),
}));
vi.mock("@/lib/hr/hr-notifications", () => ({ notifyLeaveRequested: vi.fn(), notifyLeaveReviewed: vi.fn() }));
vi.mock("@/lib/hr/leave-engine", () => ({ hasSufficientBalance: () => ({ sufficient: true, remaining: 21 }) }));
vi.mock("@/lib/services/hr/company-scope", () => ({
  crossCompanyResponse: () => null,
  employeeNotInCompanyResponse: () => Response.json({ error: "no" }, { status: 403 }),
  findEmployeeForActor: vi.fn(),
  hrCompanyListFilter: () => undefined,
}));

import { DELETE } from "@/app/api/hr/leaves/route";

const approved = {
  id: "lv1",
  employeeId: "e1",
  category: "ANNUAL",
  daysCount: 1,
  status: "APPROVED",
  Employee: { companyId: "c1", userId: null, fullName: "تيست 1", fullNameAr: "تيست 1" },
};

describe("cancelling an approved leave", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.prisma.leaveRequest.findUnique.mockResolvedValue({ ...approved });
  });

  it("keeps the request as cancelled and gives the day back", async () => {
    const res = await DELETE(
      new Request("http://localhost/api/hr/leaves", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: "lv1", reason: "الموظف لغاها" }),
      }),
    );

    expect(res.status).toBe(200);
    // The days go back to the balance it was taken from…
    expect(mocks.tx.employee.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { annualLeaveBalance: { increment: 1 } },
    });
    // …and the row stays, cancelled, with the reason.
    expect(mocks.tx.leaveRequest.update).toHaveBeenCalledWith({
      where: { id: "lv1" },
      data: expect.objectContaining({ status: "CANCELLED", rejectReason: "الموظف لغاها" }),
    });
    expect(mocks.tx.leaveRequest.delete).not.toHaveBeenCalled();
    const log = mocks.tx.approvalLog.create.mock.calls[0][0].data;
    expect(log.action).toBe("REVERSE_LEAVE");
    expect(String(log.notes)).toContain("الموظف لغاها");
  });
});
