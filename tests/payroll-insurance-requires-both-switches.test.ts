import { describe, expect, it } from "vitest";
import { computeSocialInsurance } from "@/lib/services/hr/payroll-service";

const policy = {
  insuranceEnabled: true,
  insuranceEmployeeRate: 11,
  insuranceCompanyRate: 18.75,
  insuranceMinSalary: 2000,
  insuranceMaxSalary: 12600,
};

describe("social insurance needs the policy and the employee flag", () => {
  it("computes nothing while the company policy is off", () => {
    expect(computeSocialInsurance({ ...policy, insuranceEnabled: false }, 8000)).toEqual({ employee: 0, company: 0 });
  });

  it("computes on the basic salary between the floor and the ceiling once the policy is on", () => {
    const result = computeSocialInsurance(policy, 8000);
    expect(result.employee).toBe(880);
    expect(result.company).toBe(1500);
  });

  it("holds a low salary at the policy floor and a high one at the ceiling", () => {
    expect(computeSocialInsurance(policy, 1000).employee).toBe(220);
    expect(computeSocialInsurance(policy, 30000).employee).toBe(1386);
  });
});
