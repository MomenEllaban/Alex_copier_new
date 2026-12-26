import { describe, expect, it } from "vitest";
import { formatNumberAr } from "@/lib/format-number";

describe("a zero is a zero, never «-0» (T14)", () => {
  it("prints negative zero as 0", () => {
    expect(formatNumberAr(-0)).toBe("0");
    expect(formatNumberAr(-0)).not.toContain("-");
  });

  it("keeps a real negative amount negative", () => {
    expect(formatNumberAr(-12.5)).toBe("-12.5");
  });

  it("still formats a normal amount with grouping", () => {
    expect(formatNumberAr(1234.5)).toBe("1,234.5");
  });
});
