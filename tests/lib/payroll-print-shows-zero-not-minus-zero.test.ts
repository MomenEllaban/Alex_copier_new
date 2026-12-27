import { describe, expect, it } from "vitest";
import { buildPayrollPrintHtml, type PayrollRunDetail } from "@/lib/payroll-print";

/**
 * #9 على الورق: صفر يطلع «0»، مش «-0».
 *
 * The payroll sheet printed «0 -» wherever a deduction was zero, and nobody ever
 * saw it on paper because the print button opened a blank tab. The sheet is a
 * real page now, and this reads the cells it prints for a row with nothing
 * deducted — the document's own text, not a grep of the source.
 */
const run = (): PayrollRunDetail => ({
  id: "run-1",
  companyId: "company3",
  status: "LOCKED",
  totalGross: 10000,
  totalDeductions: 0,
  totalNet: 10000,
  Period: { month: 12, year: 2026 } as PayrollRunDetail["Period"],
  Company: { id: "company3", name: "Alex Copier", nameAr: "اليكس كوبير" } as PayrollRunDetail["Company"],
  Items: [
    {
      id: "item-1",
      employeeId: "emp-1",
      basicSalary: 10000,
      allowancesAmount: 0,
      overtimeAmount: 0,
      absenceAmount: 0,
      lateAmount: 0,
      loansAmount: 0,
      advancesAmount: 0,
      bonusesAmount: 0,
      penaltiesAmount: 0,
      taxAmount: 0,
      employeeInsuranceAmount: 0,
      netSalary: 10000,
      Employee: { id: "emp-1", code: "EMP-1", fullName: "Test Employee", fullNameAr: "موظف اختبار", baseSalary: 10000 },
    },
  ],
});

const cells = (html: string) =>
  [...html.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((match) => match[1].replace(/<[^>]*>/g, "").trim());

describe("كشف الرواتب المطبوع", () => {
  it("الخصومات الصفرية تطلع «0» في الخلية، مفيش «-0» ولا «0 -»", () => {
    const printed = cells(buildPayrollPrintHtml([run()], "ar"));
    const zeros = printed.filter((cell) => cell === "0");
    expect(zeros.length).toBeGreaterThanOrEqual(8);
    expect(printed.some((cell) => cell.includes("-0") || cell === "0 -")).toBe(false);
  });

  it("وبتطبع أرقام الكشف نفسه: الراتب والاسم", () => {
    const printed = cells(buildPayrollPrintHtml([run()], "ar"));
    expect(printed).toContain("10,000");
    expect(printed).toContain("موظف اختبار");
  });
});
