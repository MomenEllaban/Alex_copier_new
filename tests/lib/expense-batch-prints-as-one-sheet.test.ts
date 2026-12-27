import { describe, expect, it } from "vitest";
import { renderExpenseBatchHtml } from "@/lib/expense-batch-print";

/**
 * ورقة الدفعة: كل سطور الحفظة الواحدة، ومجموعها، والسند اللي لكل سطر.
 *
 * One save writes one voucher per line. Each line still prints its own voucher;
 * this sheet is the operation, and its total must be the sum of the lines the
 * save wrote.
 */
const input = {
  lang: "ar" as const,
  batchId: "batch-9f2c",
  date: new Date("2026-12-27T09:00:00Z"),
  company: { name: "Alex Copier", nameAr: "شركة القطاعي", phone: "01000000000", address: "الإسكندرية" },
  treasuryName: "خزينة شركة القطاعي",
  createdByName: "مهندس رضا",
  lines: [
    { category: "إيجار", description: "إيجار ديسمبر", amount: 2500, voucherNumber: "PAY-2026-0031" },
    { category: "كهرباء", description: "فاتورة كهرباء", amount: 350.5, voucherNumber: "PAY-2026-0032" },
  ],
};

describe("an expense batch prints as one sheet", () => {
  const html = renderExpenseBatchHtml(input);

  it("lists every line with its own voucher number", () => {
    expect(html).toContain("إيجار ديسمبر");
    expect(html).toContain("فاتورة كهرباء");
    expect(html).toContain("PAY-2026-0031");
    expect(html).toContain("PAY-2026-0032");
  });

  it("carries the operation's reference and the box the money left", () => {
    expect(html).toContain("batch-9f2c");
    expect(html).toContain("خزينة شركة القطاعي");
    expect(html).toContain("مرجع الدفعة");
  });

  it("totals the lines the save wrote", () => {
    // 2,500 + 350.50
    expect(html).toContain("2,850.50");
  });

  it("says the lines are one operation, not unrelated vouchers", () => {
    expect(html).toContain("المرجع أعلاه يربطهم كعملية واحدة");
  });
});
