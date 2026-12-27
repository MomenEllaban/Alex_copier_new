import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * صرف الرواتب من خزينة مش مغطية الشهر: تحذير وسبب، مش رفض.
 *
 * Paying salaries from a box that cannot cover the month is the accountant's
 * decision (Momen, 27/12: «عايز الخزينة تقبل بالسالب عادي» و«السيستم يكون مرن»).
 * The payout posts with the written reason, exactly as an expense or a voucher
 * does — before this, the treasury posting refused and the sheet could never be
 * paid from a short box.
 */
const mocks = vi.hoisted(() => ({
  runFind: vi.fn(),
  treasuryFindFirst: vi.fn(),
  accountFindFirst: vi.fn(),
  journalCreate: vi.fn(async () => ({ id: "je-1", entryNumber: "JV-PAYOUT-2026-12-ABCD" })),
  updateMany: vi.fn(async () => ({ count: 1 })),
  runUpdate: vi.fn(async () => ({ id: "run-1", status: "LOCKED" })),
  txUpdate: vi.fn(async () => ({})),
  approvalCreate: vi.fn(async () => ({})),
  postTreasury: vi.fn(async () => ({ id: "tt-1", voucherNumber: "PAY-2026-0100" })),
  requireTreasury: vi.fn(),
  validateMapping: vi.fn(),
  auditTransaction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    payrollRun: { findUnique: mocks.runFind },
    treasury: { findFirst: mocks.treasuryFindFirst },
    account: { findFirst: mocks.accountFindFirst, count: vi.fn(async () => 4), findMany: vi.fn(async () => []) },
    hrSetting: { findUnique: vi.fn(async () => null), update: vi.fn() },
    accountingRoleMap: { upsert: vi.fn() },
  },
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return { ...actual, postTreasuryTransaction: mocks.postTreasury, requireCompanyTreasury: mocks.requireTreasury };
});
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return {
    ...actual,
    auditTransaction: (fn: (tx: unknown) => Promise<unknown>) => mocks.auditTransaction(fn),
  };
});
vi.mock("@/lib/services/hr/hr-settings-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/hr/hr-settings-service")>("@/lib/services/hr/hr-settings-service");
  return { ...actual, validatePayrollAccountMapping: mocks.validateMapping, getCompanyHrSettings: vi.fn() };
});

import { disbursePayrollRun } from "@/lib/services/hr/payroll-service";

const tx = {
  payrollRun: { updateMany: mocks.updateMany, update: mocks.runUpdate },
  journalEntry: { create: mocks.journalCreate },
  treasuryTransaction: { update: mocks.txUpdate },
  approvalLog: { create: mocks.approvalCreate },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.runFind.mockResolvedValue({
    id: "run-1",
    companyId: "company3",
    status: "LOCKED",
    totalNet: 144400,
    disbursedAt: null,
    journalEntryId: "je-accrual",
    Period: { month: 12, year: 2026 },
  });
  mocks.treasuryFindFirst.mockResolvedValue({ id: "t1", name: "خزينة شركة القطاعي", accountId: "acc-1001" });
  mocks.requireTreasury.mockResolvedValue({ id: "t1", name: "خزينة شركة القطاعي", accountId: "acc-1001" });
  mocks.accountFindFirst.mockResolvedValue({ id: "acc-1001", name: "الخزينة" });
  mocks.validateMapping.mockResolvedValue({ isValid: true, missingAccounts: [], accountIds: { salariesPayable: "acc-2002", treasury: "acc-1001" } });
  mocks.auditTransaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(tx));
});

describe("صرف كشف الرواتب من خزينة قصيرة", () => {
  it("بيمشي بالسبب المكتوب، ومش بيرفض", async () => {
    await disbursePayrollRun({
      runId: "run-1",
      actorId: "user-1",
      treasuryId: "t1",
      overdraft: { confirmInsufficientBalance: true, insufficientBalanceReason: "صرف قبل التحصيل" },
    });

    expect(mocks.postTreasury).toHaveBeenCalledTimes(1);
    const posted = mocks.postTreasury.mock.calls[0][1] as Record<string, unknown>;
    expect(posted.amount).toBe(144400);
    expect(posted.confirmInsufficientBalance).toBe(true);
    expect(posted.insufficientBalanceReason).toBe("صرف قبل التحصيل");
  });

  it("وبدون سبب مفيش تأكيد — القرار يفضل للشخص مش للتطبيق", async () => {
    await disbursePayrollRun({ runId: "run-1", actorId: "user-1", treasuryId: "t1" });
    const posted = mocks.postTreasury.mock.calls[0][1] as Record<string, unknown>;
    expect(posted.confirmInsufficientBalance).toBeUndefined();
    expect(posted.insufficientBalanceReason).toBeUndefined();
  });
});
