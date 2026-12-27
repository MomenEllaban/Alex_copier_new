/**
 * HR Settings & Configuration Service
 *
 * Centralized service to manage company-specific HR settings, policies,
 * social insurance, income tax brackets, and chart of accounts mapping.
 * Ensures zero hardcoding across all HR operations.
 */
import { prisma } from "@/lib/prisma";

/**
 * A settings save the screen must refuse, with a message the accountant can act
 * on. The route turns it into a 400 carrying this code and this Arabic line.
 */
export class HrSettingsError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HrSettingsError";
  }
}

export interface HrPolicyConfig {
  id: string;
  companyId: string;
  standardWorkingDays: number;
  dailyWorkingHours: number;
  overtimeWeekdayRate: number;
  overtimeWeekendRate: number;
  absenceDeductionMultiplier: number;
  lateGraceMinutes: number;
  /** The company's working day, used when an employee has no shift of his own. */
  workStartTime: string;
  workEndTime: string;
  /** Attendance is informational until this is on: no automatic absence/late deduction. */
  attendanceTrackingEnabled: boolean;
  lateDeductionTiers?: LateDeductionTier[];
  annualLeaveDefaultDays: number;
  sickLeaveDefaultDays: number;
  emergencyLeaveDefaultDays: number;
  maxAdvancePercentOfSalary: number;
  maxActiveLoansPerEmployee: number;
  maxLoanSalaryMultiple: number;
  insuranceEnabled: boolean;
  insuranceEmployeeRate: number;
  insuranceCompanyRate: number;
  insuranceMinSalary: number;
  insuranceMaxSalary: number;
  taxEnabled: boolean;
  taxPersonalExemption: number;
  taxBrackets?: TaxBracket[];
  payrollExpenseAccountId?: string | null;
  salariesPayableAccountId?: string | null;
  treasuryAccountId?: string | null;
  advancesAccountId?: string | null;
  loansAccountId?: string | null;
  socialInsuranceAccountId?: string | null;
  taxAuthorityAccountId?: string | null;
}

/**
 * One step of the "how much of a day's wage a late arrival costs" table.
 * Stored as a JSON column, so it needs a real shape before it is read back.
 *
 * Declared as a `type` rather than an `interface` on purpose: TypeScript only
 * gives implicit index signatures to type aliases, and Prisma's JSON input
 * types require one. An `interface` here would need an unsafe cast on every
 * write.
 */
export type LateDeductionTier = {
  /** Minutes late at which this tier starts counting. */
  fromMinutes: number;
  /** Minutes late at which this tier stops counting. */
  toMinutes: number;
  /** Share of the daily wage deducted, 0–1. */
  deductionRate: number;
};

/** One band of the progressive annual income tax scale. */
export type TaxBracket = {
  minAnnual: number;
  maxAnnual: number;
  rate: number;
};

/**
 * Reads a JSON settings column back into its declared shape.
 *
 * These columns are nullable and editable from the settings form, so the value
 * really can be anything; returning the fallback for a malformed entry beats
 * letting an `any` leak into the payroll arithmetic.
 */
function readJson<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (Array.isArray(value)) return value as T;
  return fallback;
}

/**
 * Default tax brackets based on standard progressive tax scale.
 */
/**
 * No brackets by default, on purpose.
 *
 * The owner's rule for this release: the insurance and tax switches stay closed
 * and their numbers stay zero, so nothing can reach a payslip by default. A
 * company that does run income tax enters its own brackets on the screen, and
 * the save refuses to switch tax on while every bracket is empty or zero.
 */
export const DEFAULT_TAX_BRACKETS: TaxBracket[] = [];

/**
 * Get HR Settings for a company. If none exists, creates default settings.
 */
export async function getCompanyHrSettings(companyId: string): Promise<HrPolicyConfig> {
  let settings = await prisma.hrSetting.findUnique({
    where: { companyId },
  });

  if (!settings) {
    settings = await prisma.hrSetting.create({
      data: {
        companyId,
        standardWorkingDays: 30,
        dailyWorkingHours: 8.0,
        overtimeWeekdayRate: 1.5,
        overtimeWeekendRate: 2.0,
        absenceDeductionMultiplier: 1.0,
        lateGraceMinutes: 15,
        annualLeaveDefaultDays: 21.0,
        sickLeaveDefaultDays: 7.0,
        emergencyLeaveDefaultDays: 5.0,
        maxAdvancePercentOfSalary: 50.0,
        maxActiveLoansPerEmployee: 1,
        maxLoanSalaryMultiple: 3.0,
        // Off by default, deliberately, and zero. Turning insurance on charges
        // every marked employee's salary, so it is the owner's decision, not a
        // default: a company created tonight must not start deducting on its
        // first sheet. The figures are zero too, so that switching it on by
        // accident deducts nothing and the screen refuses the save instead of
        // producing a payslip full of zeros that looks correct.
        insuranceEnabled: false,
        insuranceEmployeeRate: 0,
        insuranceCompanyRate: 0,
        insuranceMinSalary: 0,
        insuranceMaxSalary: 0,
        taxEnabled: false,
        taxPersonalExemption: 0,
        taxBrackets: DEFAULT_TAX_BRACKETS,
      },
    });
  }

  return {
    ...settings,
    lateDeductionTiers: readJson<LateDeductionTier[]>(settings.lateDeductionTiers, []),
    taxBrackets: readJson<TaxBracket[]>(settings.taxBrackets, DEFAULT_TAX_BRACKETS),
  };
}

/**
 * Update HR Settings for a company.
 */
export async function updateCompanyHrSettings(
  companyId: string,
  data: Partial<Omit<HrPolicyConfig, "id" | "companyId">>
): Promise<HrPolicyConfig> {
  const existing = await getCompanyHrSettings(companyId);

  // A switch on with nothing to deduct is worse than a switch off: the sheet
  // comes out with zeros and everyone believes the deduction was applied. The
  // rule is checked against the merged result, so flipping the switch alone is
  // refused just as firmly as saving the switch and a zero together.
  const merged = { ...existing, ...data };
  if (merged.insuranceEnabled) {
    const employeeRate = Number(merged.insuranceEmployeeRate) || 0;
    const companyRate = Number(merged.insuranceCompanyRate) || 0;
    if (employeeRate <= 0 && companyRate <= 0) {
      throw new HrSettingsError(
        "INSURANCE_RATE_MISSING",
        "مفيش نسبة تأمينات تتخصم: نسبة العامل ونسبة الشركة الاتنين صفر. اكتب النسب الأول، وبعدها افتح مفتاح التأمينات.",
      );
    }
  }
  if (merged.taxEnabled) {
    const brackets = Array.isArray(merged.taxBrackets) ? merged.taxBrackets : [];
    const hasRate = brackets.some((bracket) => Number(bracket?.rate) > 0);
    if (!hasRate) {
      throw new HrSettingsError(
        "TAX_RATE_MISSING",
        "مفيش شرائح ضريبة تتخصم: كل الشرائح صفر أو فاضية. اكتب شرائح الضريبة الأول، وبعدها افتح مفتاح الضريبة.",
      );
    }
  }

  const row = await prisma.hrSetting.update({
    where: { id: existing.id },
    data,
  });

  return {
    ...row,
    lateDeductionTiers: readJson<LateDeductionTier[]>(row.lateDeductionTiers, []),
    taxBrackets: readJson<TaxBracket[]>(row.taxBrackets, DEFAULT_TAX_BRACKETS),
  };
}

/**
 * Validate that all required accounting accounts are mapped for payroll closing.
 *
 * `requireTreasury` is off for the accrual: approving a sheet posts expense and
 * liability, which never touch a cash box. Demanding the treasury there refused
 * every approval for a company whose box was not linked yet, so a payroll sat
 * unposted for ever — the box matters when the money is paid, not when it is owed.
 */
export async function validatePayrollAccountMapping(
  companyId: string,
  options: { requireTreasury?: boolean } = {},
): Promise<{
  isValid: boolean;
  missingAccounts: string[];
  accountIds: {
    payrollExpense?: string;
    salariesPayable?: string;
    treasury?: string;
    advances?: string;
    loans?: string;
    socialInsurance?: string;
    taxAuthority?: string;
  };
}> {
  const settings = await getCompanyHrSettings(companyId);
  const missing: string[] = [];

  if (!settings.payrollExpenseAccountId) missing.push("حساب مصروف الرواتب والأجور (Payroll Expense)");
  if (!settings.salariesPayableAccountId) missing.push("حساب مستحقات العاملين/الرواتب الدائنة (Salaries Payable)");
  if (options.requireTreasury !== false && !settings.treasuryAccountId) {
    missing.push("حساب الخزينة / البنك (Treasury/Bank)");
  }
  if (!settings.advancesAccountId) missing.push("حساب سلف الموظفين (Advances)");
  if (settings.insuranceEnabled && !settings.socialInsuranceAccountId) {
    missing.push("حساب الهيئة القومية للتأمينات الاجتماعية (Social Insurance Authority)");
  }
  if (settings.taxEnabled && !settings.taxAuthorityAccountId) {
    missing.push("حساب مصلحة الضرائب / كسب العمل (Tax Authority)");
  }

  // Also verify that the accounts exist in the Account table
  const accountIdsToCheck = [
    settings.payrollExpenseAccountId,
    settings.salariesPayableAccountId,
    settings.treasuryAccountId,
    settings.advancesAccountId,
    settings.loansAccountId,
    settings.socialInsuranceAccountId,
    settings.taxAuthorityAccountId,
  ].filter(Boolean) as string[];

  if (accountIdsToCheck.length > 0) {
    const existingAccounts = await prisma.account.findMany({
      where: { id: { in: accountIdsToCheck }, companyId },
      select: { id: true, name: true },
    });
    const foundSet = new Set(existingAccounts.map((a) => a.id));

    if (settings.payrollExpenseAccountId && !foundSet.has(settings.payrollExpenseAccountId)) {
      missing.push(`حساب مصروف الرواتب المحدد غير موجود برقم (${settings.payrollExpenseAccountId})`);
    }
    if (settings.salariesPayableAccountId && !foundSet.has(settings.salariesPayableAccountId)) {
      missing.push(`حساب مستحقات الرواتب المحدد غير موجود برقم (${settings.salariesPayableAccountId})`);
    }
    if (settings.treasuryAccountId && !foundSet.has(settings.treasuryAccountId)) {
      missing.push(`حساب الخزينة المحدد غير موجود برقم (${settings.treasuryAccountId})`);
    }
  }

  return {
    isValid: missing.length === 0,
    missingAccounts: missing,
    accountIds: {
      payrollExpense: settings.payrollExpenseAccountId ?? undefined,
      salariesPayable: settings.salariesPayableAccountId ?? undefined,
      treasury: settings.treasuryAccountId ?? undefined,
      advances: settings.advancesAccountId ?? undefined,
      loans: settings.loansAccountId ?? undefined,
      socialInsurance: settings.socialInsuranceAccountId ?? undefined,
      taxAuthority: settings.taxAuthorityAccountId ?? undefined,
    },
  };
}
