import { describe, expect, it } from "vitest";
import { allocateCollections, buildInstallmentSchedule } from "@/lib/contract-receivables";

/**
 * مستحقات عقد الإيجار الآجل (T15 decision 2).
 *
 * A deferred rent contract owes its rent from the day it starts, not only when
 * the money is collected, so the contract's value is split over the cycles it
 * falls due in. Two properties matter and both are locked here: the cycles add
 * up to the contract's value to the piaster, and the money collected is applied
 * oldest cycle first so the schedule never claims a payment the treasury does
 * not have.
 */

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("the rent schedule", () => {
  it("gives a yearly contract one cycle per month, due on the start day", () => {
    const rows = buildInstallmentSchedule({
      startDate: d("2026-01-01"),
      endDate: d("2026-12-31"),
      billingCycle: "MONTHLY",
      value: 12_000,
    });
    expect(rows).toHaveLength(12);
    expect(rows[0].dueDate.toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(rows[11].dueDate.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(rows.every((row) => row.amount === 1_000)).toBe(true);
  });

  it("follows the billing cycle, not a fixed month", () => {
    const quarterly = buildInstallmentSchedule({
      startDate: d("2026-01-15"),
      endDate: d("2026-12-31"),
      billingCycle: "QUARTERLY",
      value: 12_000,
    });
    expect(quarterly).toHaveLength(4);
    expect(quarterly[1].dueDate.toISOString().slice(0, 10)).toBe("2026-04-15");
  });

  it("adds up to the contract's value exactly, even when it does not divide", () => {
    const rows = buildInstallmentSchedule({
      startDate: d("2026-01-01"),
      endDate: d("2026-12-31"),
      billingCycle: "MONTHLY",
      value: 1_000,
    });
    const total = Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100;
    expect(total).toBe(1_000);
    // 1,000 / 12 = 83.33 each; the 4 piasters the rounding leaves ride on the
    // last cycle rather than vanishing.
    expect(rows[rows.length - 1].amount).toBe(83.37);
  });

  it("keeps a month-end start on the last day of a shorter month", () => {
    const rows = buildInstallmentSchedule({
      startDate: d("2026-01-31"),
      endDate: d("2026-04-30"),
      billingCycle: "MONTHLY",
      value: 300,
    });
    expect(rows[1].dueDate.toISOString().slice(0, 10)).toBe("2026-02-28");
    expect(rows[2].dueDate.toISOString().slice(0, 10)).toBe("2026-03-31");
  });

  it("writes nothing for a contract with no value", () => {
    expect(
      buildInstallmentSchedule({ startDate: d("2026-01-01"), endDate: d("2026-12-31"), billingCycle: "MONTHLY", value: 0 }),
    ).toEqual([]);
  });

  it("still owes the rent when the term is shorter than one cycle", () => {
    const rows = buildInstallmentSchedule({
      startDate: d("2026-01-01"),
      endDate: d("2026-01-20"),
      billingCycle: "MONTHLY",
      value: 500,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].amount).toBe(500);
  });
});

describe("what was collected", () => {
  const rows = [
    { sequence: 1, dueDate: d("2026-01-01"), amount: 1_000 },
    { sequence: 2, dueDate: d("2026-02-01"), amount: 1_000 },
    { sequence: 3, dueDate: d("2026-03-01"), amount: 1_000 },
  ];

  it("pays the oldest cycle first", () => {
    const paid = allocateCollections(rows, 1_500);
    expect(paid.map((row) => row.paid)).toEqual([1_000, 500, 0]);
    expect(paid.map((row) => row.remaining)).toEqual([0, 500, 1_000]);
  });

  it("never claims more than the cycle is worth, and ignores a negative total", () => {
    const over = allocateCollections(rows, 5_000);
    expect(over.map((row) => row.paid)).toEqual([1_000, 1_000, 1_000]);
    expect(allocateCollections(rows, -50).every((row) => row.paid === 0)).toBe(true);
  });
});
