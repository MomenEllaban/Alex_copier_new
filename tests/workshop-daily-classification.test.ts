import { describe, expect, it } from "vitest";
import { workshopClassificationLabel } from "@/lib/workshop-daily-classification";

const labels = {
  serviceRevenue: "خدمة ورشة",
  cashCollection: "تحصيل نقدي",
  otherIncome: "إيراد آخر",
  noCategory: "بدون تصنيف",
};

describe("workshop day classification cell (T11)", () => {
  it("shows only the revenue type for money in", () => {
    expect(workshopClassificationLabel({ direction: "IN", revenueType: "SERVICE_REVENUE", categoryName: "خدمة ورشة" }, labels))
      .toBe("خدمة ورشة");
  });

  it("never mixes the category with the revenue type", () => {
    const label = workshopClassificationLabel(
      { direction: "IN", revenueType: "CASH_COLLECTION", categoryName: "بدون تصنيف" },
      labels,
    );
    expect(label).toBe("تحصيل نقدي");
    expect(label).not.toContain("بدون تصنيف");
  });

  it("shows the expense category for money out, and says so when there is none", () => {
    expect(workshopClassificationLabel({ direction: "OUT", categoryName: "كهرباء" }, labels)).toBe("كهرباء");
    expect(workshopClassificationLabel({ direction: "OUT", categoryName: null }, labels)).toBe("بدون تصنيف");
  });

  it("says «بدون تصنيف» for money in with no type at all", () => {
    expect(workshopClassificationLabel({ direction: "IN", revenueType: null }, labels)).toBe("بدون تصنيف");
  });
});
