import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The owner's rule for this release: the insurance and tax switches stay closed
 * and every figure behind them stays zero, so nothing can reach a payslip by
 * default or by accident.
 *
 * The switch alone is not enough. A switch that can be turned on while its rates
 * are zero produces a run full of zeros that looks correct — the worst outcome,
 * because nobody goes looking again. So the save refuses that combination, and
 * the defaults themselves are zero.
 */
const db = vi.hoisted(() => ({
  hrSetting: { create: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { hrSetting: db.hrSetting } }));

import { getCompanyHrSettings, updateCompanyHrSettings, HrSettingsError } from "@/lib/services/hr/hr-settings-service";

const zeroRow = {
  id: "hr-1",
  companyId: "company1",
  standardWorkingDays: 30,
  dailyWorkingHours: 8,
  overtimeWeekdayRate: 1.5,
  overtimeWeekendRate: 2,
  absenceDeductionMultiplier: 1,
  lateGraceMinutes: 15,
  annualLeaveDefaultDays: 21,
  sickLeaveDefaultDays: 7,
  emergencyLeaveDefaultDays: 5,
  maxAdvancePercentOfSalary: 50,
  maxActiveLoansPerEmployee: 1,
  maxLoanSalaryMultiple: 3,
  insuranceEnabled: false,
  insuranceEmployeeRate: 0,
  insuranceCompanyRate: 0,
  insuranceMinSalary: 0,
  insuranceMaxSalary: 0,
  taxEnabled: false,
  taxPersonalExemption: 0,
  taxBrackets: "[]",
  lateDeductionTiers: "[]",
};

describe("a company's first HR settings row", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.hrSetting.findUnique.mockResolvedValue(null);
    db.hrSetting.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...zeroRow, ...data }));
  });

  it("is created with both switches closed and every figure zero", async () => {
    await getCompanyHrSettings("company1");
    const data = db.hrSetting.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data.insuranceEnabled).toBe(false);
    expect(data.taxEnabled).toBe(false);
    expect(data.insuranceEmployeeRate).toBe(0);
    expect(data.insuranceCompanyRate).toBe(0);
    expect(data.insuranceMinSalary).toBe(0);
    expect(data.insuranceMaxSalary).toBe(0);
    expect(data.taxPersonalExemption).toBe(0);
    expect(data.taxBrackets).toEqual([]);
  });
});

describe("turning a switch on with nothing to deduct", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.hrSetting.findUnique.mockResolvedValue(zeroRow);
    db.hrSetting.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...zeroRow, ...data }));
  });

  it("refuses insurance on while both shares are zero", async () => {
    await expect(updateCompanyHrSettings("company1", { insuranceEnabled: true })).rejects.toBeInstanceOf(HrSettingsError);
    await expect(updateCompanyHrSettings("company1", { insuranceEnabled: true })).rejects.toMatchObject({
      code: "INSURANCE_RATE_MISSING",
    });
    expect(db.hrSetting.update).not.toHaveBeenCalled();
  });

  it("refuses tax on while no bracket carries a rate", async () => {
    await expect(updateCompanyHrSettings("company1", { taxEnabled: true })).rejects.toMatchObject({
      code: "TAX_RATE_MISSING",
    });
    expect(db.hrSetting.update).not.toHaveBeenCalled();
  });

  it("accepts insurance on once the shares are entered in the same save", async () => {
    await updateCompanyHrSettings("company1", {
      insuranceEnabled: true,
      insuranceEmployeeRate: 11,
      insuranceCompanyRate: 18.75,
    });
    expect(db.hrSetting.update).toHaveBeenCalled();
  });

  it("accepts tax on once a bracket carries a rate", async () => {
    await updateCompanyHrSettings("company1", {
      taxEnabled: true,
      taxBrackets: [{ minAnnual: 0, maxAnnual: 40000, rate: 0.1 }],
    });
    expect(db.hrSetting.update).toHaveBeenCalled();
  });

  it("still saves ordinary changes with both switches closed", async () => {
    await updateCompanyHrSettings("company1", { lateGraceMinutes: 10 });
    expect(db.hrSetting.update).toHaveBeenCalled();
  });
});
