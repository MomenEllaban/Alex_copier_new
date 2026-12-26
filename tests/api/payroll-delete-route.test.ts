import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    payrollRun: { findUnique: vi.fn(), delete: vi.fn() },
    payrollItem: { findMany: vi.fn(), deleteMany: vi.fn() },
    payrollItemComponent: { deleteMany: vi.fn() },
    employeeAdvanceSchedule: { count: vi.fn() },
    loanInstallment: { count: vi.fn() },
    employeeBonus: { count: vi.fn() },
    employeePenalty: { count: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: { findMany: vi.fn(async () => []), deleteMany: vi.fn(async () => ({ count: 0 })) },
    $transaction: vi.fn(),
  },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));

const cancel = vi.hoisted(() => vi.fn(async () => ({ id: "run_1", status: "DRAFT" })));
vi.mock("@/lib/services/hr/payroll-service", () => ({
  cancelPayrollRun: cancel,
  PayrollRefusal: class PayrollRefusal extends Error {
    code = "PAYROLL_REFUSED";
    status = 409;
  },
}));

import { DELETE } from "@/app/api/hr/payroll/[id]/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER", companyId: "cmp_1" };

/**
 * Every removal of a sheet now carries a reason — a draft that is erased and a
 * run that is cancelled alike — so the reason is part of the call.
 */
function call(reason: string | null = "اتعمل بالغلط على شركة غلط") {
  return DELETE(
    new Request("http://localhost/api/hr/payroll/run_1", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(reason === null ? {} : { reason }),
    }),
    { params: Promise.resolve({ id: "run_1" }) },
  );
}

describe("DELETE /api/hr/payroll/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    cancel.mockResolvedValue({ id: "run_1", status: "DRAFT" });
    mocks.requireAction.mockResolvedValue(gm);
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1",
      status: "APPROVED",
      companyId: "cmp_1",
      journalEntryId: null,
      disbursedAt: null,
    });
    mocks.prisma.payrollItem.findMany.mockResolvedValue([{ id: "item_1" }]);
    mocks.prisma.employeeAdvanceSchedule.count.mockResolvedValue(0);
    mocks.prisma.loanInstallment.count.mockResolvedValue(0);
    mocks.prisma.employeeBonus.count.mockResolvedValue(0);
    mocks.prisma.employeePenalty.count.mockResolvedValue(0);
    mocks.prisma.$transaction.mockImplementation(async (cb: (tx: typeof mocks.prisma) => Promise<unknown>) => cb(mocks.prisma));
  });

  // A run that already moved money is never erased: it is cancelled with the
  // reason the person wrote, and every effect it posted is reversed.
  it("cancels a locked run with the reason, instead of erasing it", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "LOCKED", companyId: "cmp_1", journalEntryId: null, disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalledWith("run_1", "gm_1", "اتعمل بالغلط على شركة غلط", expect.anything());
    expect(mocks.prisma.payrollRun.delete).not.toHaveBeenCalled();
  });

  it("cancels when payroll items already applied", async () => {
    mocks.prisma.employeeBonus.count.mockResolvedValue(1);
    const res = await call();
    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalled();
  });

  it("cancels when the run already posted a journal entry", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "APPROVED", companyId: "cmp_1", journalEntryId: "je_1", disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(cancel).toHaveBeenCalled();
  });

  it("deletes a clean draft run", async () => {
    mocks.prisma.payrollRun.findUnique.mockResolvedValue({
      id: "run_1", status: "DRAFT", companyId: "cmp_1", journalEntryId: null, disbursedAt: null,
    });
    const res = await call();
    expect(res.status).toBe(200);
    expect(mocks.prisma.payrollRun.delete).toHaveBeenCalledWith({ where: { id: "run_1" } });
  });

  it("refuses any removal without a reason, and says what the reason is for", async () => {
    const res = await call(null);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("REASON_REQUIRED");
    expect(body.error).toContain("سبب");
    // Nothing was erased.
    expect(mocks.prisma.payrollRun.delete).not.toHaveBeenCalled();
  });
});
