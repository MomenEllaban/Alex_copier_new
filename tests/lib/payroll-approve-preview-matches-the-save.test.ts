import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * معاينة اعتماد كشف الرواتب بتعرض أرقام الحفظ نفسه.
 *
 * The payroll block's standard is the one the first six set: the window shows
 * what the save will write, computed by the same server function inside a
 * transaction that is thrown away. This test proves it for approve: the accrual
 * the preview shows is the accrual the save posts, to the piaster.
 */
const mocks = vi.hoisted(() => ({
  transaction: vi.fn(),
  runFind: vi.fn(),
  entryFindFirst: vi.fn(),
  runUpdate: vi.fn(),
  postJournal: vi.fn(async () => undefined),
  validateMapping: vi.fn(),
  ensureAccounts: vi.fn(async () => []),
  auditTransaction: vi.fn(),
  recordAudit: vi.fn(),
  claimAudit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: mocks.transaction,
    payrollRun: { findUnique: mocks.runFind, update: mocks.runUpdate },
    journalEntry: { findFirst: mocks.entryFindFirst },
    account: { count: vi.fn(async () => 4), findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    hrSetting: { findUnique: vi.fn(async () => null), update: vi.fn() },
    accountingRoleMap: { upsert: vi.fn() },
  },
}));
vi.mock("@/lib/hr-payroll-journal", async () => {
  const actual = await vi.importActual<typeof import("@/lib/hr-payroll-journal")>("@/lib/hr-payroll-journal");
  return { ...actual, postPayrollRunJournal: mocks.postJournal };
});
vi.mock("@/lib/services/hr/hr-settings-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/hr/hr-settings-service")>("@/lib/services/hr/hr-settings-service");
  return { ...actual, validatePayrollAccountMapping: mocks.validateMapping, getCompanyHrSettings: vi.fn() };
});
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return { ...actual, auditTransaction: mocks.auditTransaction, recordAudit: mocks.recordAudit, claimAudit: mocks.claimAudit };
});

import { previewApprovePayrollRun } from "@/lib/payroll/preview-approve";
import { approvePayrollRun } from "@/lib/services/hr/payroll-service";

const run = {
  id: "run-1",
  companyId: "company3",
  status: "CALCULATED",
  scopeKey: "MONTHLY",
  totalGross: 10000,
  totalNet: 8000,
  totalAdvances: 500,
  totalLoanInstallments: 0,
  totalPenalties: 200,
  totalAbsenceDeductions: 0,
  totalLateDeductions: 0,
  totalEmployeeInsurance: 300,
  totalCompanyInsurance: 400,
  calculatedAt: new Date("2026-12-01T09:00:00Z"),
  approvedBy: null,
  approvedAt: null,
  Period: { month: 12, year: 2026 },
};

const tx = {
  account: { count: vi.fn(async () => 4) },
  payrollRun: {
    findUnique: mocks.runFind,
    update: mocks.runUpdate,
  },
  journalEntry: { findFirst: mocks.entryFindFirst },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.runFind.mockResolvedValue(run);
  mocks.runUpdate.mockResolvedValue({ ...run, status: "APPROVED" });
  mocks.validateMapping.mockResolvedValue({ isValid: true, missingAccounts: [], accountIds: { salariesPayable: "acc-2002", socialInsurance: "acc-2103" } });
  mocks.entryFindFirst.mockResolvedValue({
    entryNumber: "JE-2026-AAA111",
    items: [
      { debit: 10000, credit: 0, account: { name: "5101 مصروف الرواتب" } },
      { debit: 0, credit: 8000, account: { name: "2002 مستحقات الرواتب" } },
      { debit: 0, credit: 2000, account: { name: "2103 التأمينات" } },
    ],
  });
  mocks.transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(tx));
});

describe("اعتماد كشف الرواتب: المعاينة والحفظ من نفس الحساب", () => {
  it("المعاينة بتعرض نفس أرقام القيد اللي الحفظ بيترحل", async () => {
    const preview = await previewApprovePayrollRun("run-1", "user-1");

    expect(preview.kind).toBe("اعتماد كشف الرواتب");
    expect(preview.reference).toBe("12/2026");
    const amounts = Object.fromEntries(preview.amounts.map((a) => [a.label, a.value]));
    expect(amounts["إجمالي الرواتب"]).toBe(10000);
    expect(amounts["إجمالي الخصومات"]).toBe(1000); // 500 سلف + 200 جزاءات + 300 تأمينات
    expect(amounts["صافي المستحق للموظفين"]).toBe(8000);

    const status = preview.effects.find((e) => e.label === "حالة الكشف");
    expect(status?.before).toBe("CALCULATED");
    expect(status?.after).toBe("APPROVED");
    expect(preview.journal?.total).toBe(10000);

    // وما الحفظ بيكتب نفس الحاجة؟
    mocks.postJournal.mockClear();
    await approvePayrollRun("run-1", "user-1");
    const posted = mocks.postJournal.mock.calls[0][1] as Record<string, number>;
    expect(posted.totalGross).toBe(amounts["إجمالي الرواتب"]);
    expect(posted.totalWithheld).toBe(200);
    expect(posted.totalAdvances).toBe(500);
    expect(posted.totalEmployeeInsurance).toBe(300);
    expect(amounts["إجمالي الخصومات"]).toBe(
      posted.totalAdvances + posted.totalWithheld + posted.totalEmployeeInsurance,
    );
  });

  it("لو الحفظ هيرفض، المعاينة بتقول نفس السبب بدل ما تعرض رقم مش هيحصل", async () => {
    mocks.validateMapping.mockResolvedValue({
      isValid: false,
      missingAccounts: ["2002 مستحقات الرواتب"],
      accountIds: { salariesPayable: null, socialInsurance: null },
    });
    await expect(previewApprovePayrollRun("run-1", "user-1")).rejects.toThrow(/حسابات الرواتب مش مكتملة/);
    // ولم يتكتب حاجة: مفيش قيد اترحل ولا الكشف اتغير
    expect(mocks.postJournal).not.toHaveBeenCalled();
  });
});
