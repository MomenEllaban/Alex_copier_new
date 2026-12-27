import { describe, expect, it } from "vitest";
import { buildExpenseBatchBody, expenseRowsTotal } from "@/lib/expenses/expense-batch-body";

/**
 * سطور «مصروف» في إذن الصرف بتبني جسم الدفعة اللي شاشة المصروفات بتحفظه.
 *
 * One row is today's single expense; more than one is the expenses batch. The
 * body is built once here so the preview and the save send the same thing.
 */
const categories = [
  { id: "cat-rent", name: "إيجار" },
  { id: "cat-power", name: "كهرباء" },
];

describe("the «مصروف» rows become the batch body", () => {
  it("names each line's category and rounds its amount", () => {
    const body = buildExpenseBatchBody({
      companyId: "c1",
      treasuryId: "t1",
      clientRequestId: "req-1",
      rows: [
        { categoryId: "cat-rent", description: "إيجار ديسمبر", amount: "2500" },
        { categoryId: "cat-power", description: "فاتورة كهرباء", amount: "350.505" },
      ],
      categories,
    });
    expect(body.items).toHaveLength(2);
    expect(body.items[0]).toEqual({
      categoryId: "cat-rent",
      category: "إيجار",
      description: "إيجار ديسمبر",
      amount: 2500,
    });
    expect(body.items[1].amount).toBe(350.51);
    expect(body.companyId).toBe("c1");
    expect(body.treasuryId).toBe("t1");
  });

  it("drops a line with no amount or no description instead of sending a zero", () => {
    const body = buildExpenseBatchBody({
      companyId: "c1",
      rows: [
        { categoryId: "cat-rent", description: "إيجار", amount: "100" },
        { categoryId: "", description: "سطر فاضي", amount: "" },
        { categoryId: "", description: "", amount: "50" },
      ],
      categories,
    });
    expect(body.items).toHaveLength(1);
    // A line with no category is allowed; the server treats it as a general expense.
    expect(body.treasuryId).toBeUndefined();
  });

  it("totals the rows the way the voucher card shows them", () => {
    expect(
      expenseRowsTotal([
        { categoryId: "", description: "أ", amount: "2500" },
        { categoryId: "", description: "ب", amount: "350.5" },
      ]),
    ).toBe(2850.5);
  });
});
