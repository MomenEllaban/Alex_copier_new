import { describe, expect, it } from "vitest";
import { formatMoneyAr, formatNumberAr } from "@/lib/format-number";

/**
 * «-0» is not an amount.
 *
 * The payroll items screen printed it 173 times on a 28-employee sheet: a value
 * that is not exactly zero — a rounded share, a deduction that nets to a hair
 * below — formatted to two decimals comes out as «-0», and the reader sees a
 * deduction where there is nothing. The fix belongs in the formatter, so every
 * column and every screen gets it.
 */
describe("a value that rounds to nothing prints as nothing", () => {
  it("drops the sign when the rounded value is zero", () => {
    expect(formatNumberAr(-0.0001)).toBe("0");
    expect(formatNumberAr(-0.001)).toBe("0");
    expect(formatNumberAr(-0)).toBe("0");
    expect(formatNumberAr(-0.4, { maximumFractionDigits: 0 })).toBe("0");
  });

  it("keeps a real negative", () => {
    expect(formatNumberAr(-0.01)).toBe("-0.01");
    expect(formatNumberAr(-12.5)).toBe("-12.5");
    expect(formatMoneyAr(-3)).toBe("-3 ج.م");
  });

  it("leaves positive values alone", () => {
    expect(formatNumberAr(0)).toBe("0");
    expect(formatNumberAr(1234.567)).toBe("1,234.57");
  });
});
