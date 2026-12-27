import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * معاينة قفل كشف الرواتب بتعرض أرقام القفل نفسه.
 *
 * The window says what locking does: the sheet moves APPROVED → LOCKED, the
 * advances it consumes come off the employees' open balances, the entry is
 * written, and no cash moves. This pins those figures to the run the save reads,
 * and pins that the preview ran the save's own function — the status update the
 * lock performs is the one the preview saw.
 */
const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  runFind: vi.fn(),
  runUpdate: vi.fn(),
  journalCreate: vi.fn(),
  journalFindFirst: vi.fn(),
  scheduleFindMany: vi.fn(async () => []),
  scheduleUpdate: vi.fn(async () => ({})),
  advanceFindMany: vi.fn(async () => []),
  advanceUpdate: vi.fn(async () => ({})),
  loanInstallmentFindMany: vi.fn(async () => []),
  loanInstallmentUpdate: vi.fn(async () => ({})),
  approvalCreate: vi.fn(async () => ({})),
  validateMapping: vi.fn(),
  auditTransaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: mocks.transaction,
    payrollRun: { findUnique: mocks.runFind, update: mocks.runUpdate },
    journalEntry: { findFirst: mocks.journalFindFirst, create: mocks.journalCreate },
  },
}));
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return { ...actual, auditTransaction: (fn: (tx: unknown) => Promise<unknown>) => mocks.auditTransaction(fn) };
});
vi.mock("@/lib/services/hr/hr-settings-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/hr/hr-settings-service")>("@/lib/services/hr/hr-settings-service");
  return { ...actual, validatePayrollAccountMapping: mocks.validateMapping, getCompanyHrSettings: vi.fn() };
});

import { previewLockPayrollRun } from "@/lib/payroll/preview-lock";

const run = {
  id: "run-1",
  companyId: "company3",
  status: "APPROVED",
  scopeKey: "MONTHLY",
  totalGross: 144400,
  totalNet: 142400,
  totalAdvances: 2000,
  totalLoanInstallments: 0,
  totalPenalties: 0,
  totalAbsenceDeductions: 0,
  totalLateDeductions: 0,
  approvedBy: "user-1",
  approvedAt: new Date("2026-12-27T19:00:00Z"),
  journalEntryId: "je-accrual",
  Period: { month: 12, year: 2026 },
  Items: [{ id: "item-1", employeeId: "emp-1", basicSalary: 20000 }],
};

const tx = {
  payrollRun: { update: mocks.runUpdate, findUnique: mocks.runFind },
  journalEntry: { create: mocks.journalCreate, findFirst: mocks.journalFindFirst, findMany: vi.fn(async () => []), update: vi.fn(async () => ({})) },
  employeeAdvanceSchedule: { findMany: mocks.scheduleFindMany, update: mocks.scheduleUpdate },
  employeeAdvance: { findMany: mocks.advanceFindMany, update: mocks.advanceUpdate },
  loanInstallment: { findMany: mocks.loanInstallmentFindMany, update: mocks.loanInstallmentUpdate },
  employeePenalty: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
  employeeLoan: { findMany: vi.fn(async () => []) },
  employeeBonus: { findMany: vi.fn(async () => []), updateMany: vi.fn(async () => ({ count: 0 })) },
  approvalLog: { create: mocks.approvalCreate },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.runFind.mockResolvedValue(run);
  mocks.runUpdate.mockImplementation(async (args: { data: Record<string, unknown> }) => ({ ...run, ...args.data }));
  mocks.journalCreate.mockResolvedValue({ id: "je-lock", entryNumber: "JV-LOCK-1" });
  mocks.journalFindFirst.mockResolvedValue({
    items: [
      { debit: 144400, credit: 0, account: { name: "5101 مصروف الرواتب" } },
      { debit: 0, credit: 144400, account: { name: "2002 مستحقات الرواتب" } },
    ],
  });
  mocks.validateMapping.mockResolvedValue({ isValid: true, missingAccounts: [], accountIds: { salariesPayable: "acc-2002", treasury: "acc-1001", socialInsurance: "acc-2103", penalties: "acc-2005", advances: "acc-1201" } });
  mocks.auditTransaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(tx));
  mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(tx));
});

describe("قفل كشف الرواتب: المعاينة بتشوف اللي القفل بيكتبه", () => {
  it("بتعرض صافي الكشف والسلف اللي بتتخصم، والحالة APPROVED → LOCKED", async () => {
    const preview = await previewLockPayrollRun("run-1", "user-1");

    const amounts = Object.fromEntries(preview.amounts.map((a) => [a.label, a.value]));
    expect(amounts["صافي الكشف"]).toBe(142400);
    expect(amounts["سلف هتتخصم من أرصدة الموظفين"]).toBe(2000);
    expect(amounts["أقساط سلف هتتقفل"]).toBe(0);

    const status = preview.effects.find((e) => e.label === "حالة الكشف");
    expect(status?.before).toBe("APPROVED");
    expect(status?.after).toBe("LOCKED");

    // القفل نفسه هو اللي اتنفذ جوه التراجع: نفس دالة الحفظ كتبت الحالة
    const wroteLocked = mocks.runUpdate.mock.calls.some(
      (call) => (call[0] as { data?: { status?: string } }).data?.status === "LOCKED",
    );
    expect(wroteLocked).toBe(true);
  });

  it("وبتقول إن الخزينة مش بتتحرك في القفل", async () => {
    const preview = await previewLockPayrollRun("run-1", "user-1");
    const treasury = preview.effects.find((e) => e.label === "الخزينة");
    expect(treasury?.before).toBe("بدون تغيير");
    expect(treasury?.after).toBe("بدون تغيير");
  });
});
