import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * معاينة احتساب الكشف بتعرض أرقام الحفظ نفسه.
 *
 * Calculating a sheet writes a run, an item per employee and every component
 * behind them, and recalculating deletes the old items first. The window has to
 * say that with the save's own numbers, so this test pins two things: the
 * preview runs the calculation on the transaction it will roll back (never on
 * the global client, which would write for real), and every figure it prints is
 * the figure that calculation returned.
 */
const mocks = vi.hoisted(() => ({
  calculate: vi.fn(),
  auditTransaction: vi.fn(),
  // The transaction the preview hands the calculation. Its reads answer here so
  // the window's "what is there now" lines are the same shape the real one sees.
  tx: {
    name: "preview-tx",
    payrollPeriod: { findUnique: vi.fn(async () => null) },
    payrollRun: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    employee: { findMany: vi.fn(async () => []) },
  },
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    $transaction: vi.fn(),
    payrollPeriod: { findUnique: vi.fn(async () => null) },
    payrollRun: { findUnique: vi.fn(async () => null), findMany: vi.fn(async () => []) },
    employee: { findMany: vi.fn(async () => []) },
  },
}));

// The preview owns the transaction; the calculation must join it.
vi.mock("@/lib/preview", () => ({
  previewInRollback: async (run: (tx: unknown) => Promise<unknown>) => run(mocks.tx),
}));

vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return { ...actual, auditTransaction: mocks.auditTransaction };
});

vi.mock("@/lib/services/hr/payroll-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/hr/payroll-service")>(
    "@/lib/services/hr/payroll-service",
  );
  return { ...actual, calculatePayrollRun: mocks.calculate };
});

import { previewCalculatePayrollRun } from "@/lib/payroll/preview-calculate";

const savedRun = {
  id: "run-1",
  status: "DRAFT",
  totalGross: 11_000,
  totalDeductions: 1_250.5,
  totalNet: 9_749.5,
  totalBasic: 10_000,
  totalAllowances: 1_000,
  totalBonuses: 0,
  totalOvertime: 0,
  totalAbsenceDeductions: 0,
  totalLateDeductions: 0,
  totalPenalties: 0,
  totalAdvances: 750.5,
  totalLoanInstallments: 500,
  totalEmployeeInsurance: 0,
  totalCompanyInsurance: 0,
  totalTax: 0,
  employeeCount: 2,
  Items: [
    { advancesAmount: 500.5, notes: "تم ترحيل 200.00 ج.م من السلف للشهر التالي حتى لا يصبح صافي الراتب سالباً", Employee: { fullNameAr: "أحمد" } },
    { advancesAmount: 250, notes: null, Employee: { fullNameAr: "منى" } },
  ],
};

describe("calculate preview", () => {
  beforeEach(() => {
    mocks.calculate.mockReset();
    mocks.auditTransaction.mockReset();
    mocks.calculate.mockResolvedValue(savedRun);
    mocks.tx.payrollPeriod.findUnique.mockResolvedValue(null);
    mocks.tx.payrollRun.findUnique.mockResolvedValue(null);
    mocks.tx.payrollRun.findMany.mockResolvedValue([]);
    mocks.tx.employee.findMany.mockResolvedValue([]);
  });

  it("runs the calculation inside the preview's own transaction", async () => {
    await previewCalculatePayrollRun({ companyId: "company1", month: 12, year: 2026, actorId: "u1" });

    expect(mocks.calculate).toHaveBeenCalledTimes(1);
    expect(mocks.calculate.mock.calls[0][0]).toMatchObject({
      companyId: "company1",
      month: 12,
      year: 2026,
      client: mocks.tx,
    });
    // The save's own transaction helper would commit on the global client.
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
  });

  it("prints the figures the calculation wrote, not its own sum", async () => {
    const preview = await previewCalculatePayrollRun({ companyId: "company1", month: 12, year: 2026 });

    const amount = (label: string) => preview.amounts.find((a) => a.label === label)?.value;
    expect(amount("إجمالي الرواتب والبدلات")).toBe(11_000);
    expect(amount("إجمالي الخصومات")).toBe(1_250.5);
    expect(amount("صافي المستحق للموظفين")).toBe(9_749.5);
    expect(amount("عدد الموظفين في الكشف")).toBe(2);

    const effect = (label: string) => preview.effects.find((e) => e.label === label);
    expect(effect("صافي الكشف")?.after).toBe(9_749.5);
    expect(effect("السلف المستقطعة")?.after).toBe(750.5);
    expect(effect("حالة الكشف")?.after).toBe("DRAFT");
    // No entry, no cash: calculating only computes.
    expect(effect("القيد المحاسبي والخزينة")?.note).toContain("مبيعملش قيد");
  });

  it("says out loud that the sheet is a new one, or that an existing one is replaced", async () => {
    const fresh = await previewCalculatePayrollRun({ companyId: "company1", month: 12, year: 2026 });
    expect(fresh.effects.find((e) => e.label === "كشف الشهر")?.before).toBe("لا يوجد");
    expect(fresh.effects.find((e) => e.label === "كشف الشهر")?.after).toContain("جديد");

    // An approved sheet coming back to draft is the dangerous one: its accrual
    // link is cleared and it has to be approved again.
    mocks.tx.payrollPeriod.findUnique.mockResolvedValue({ id: "period-1" });
    mocks.tx.payrollRun.findUnique.mockResolvedValue({
      id: "run-1",
      status: "APPROVED",
      employeeCount: 2,
      totalNet: 8_000,
      journalEntryId: "JE-1",
      _count: { Items: 2 },
    });

    const replace = await previewCalculatePayrollRun({ companyId: "company1", month: 12, year: 2026 });
    expect(replace.effects.find((e) => e.label === "صافي الكشف")?.before).toBe(8_000);
    expect(replace.warnings.join(" ")).toContain("معتمد بالفعل");
    expect(replace.warnings.join(" ")).toContain("تعتمده تاني");
  });

  it("carries the calculation's own per-employee notes into the window", async () => {
    const preview = await previewCalculatePayrollRun({ companyId: "company1", month: 12, year: 2026 });
    expect(preview.warnings.some((w) => w.includes("أحمد") && w.includes("ترحيل"))).toBe(true);
  });
});
