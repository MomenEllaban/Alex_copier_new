import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { buildCashLedger, cashLedgerTotals, type CashLedgerLabels } from "@/lib/company-report-ledger";

/**
 * كشف النشاط لازم يجمع نفس اللي الكروت بتجمعه.
 *
 * On company3 the tab said «لا توجد بيانات» under cards counting 512,114: the
 * tab was built from a set that dropped transfers and reversed pairs while the
 * cards counted every posted voucher. Same company, same period, two answers.
 */
const LABELS: CashLedgerLabels = {
  receipt: "إذن استلام نقدية",
  payment: "إذن صرف نقدية",
  transfer: "تحويل بين خزينتين",
  reversal: "عكس",
  contract: (n) => `عقد ${n}`,
};

const movements = [
  { id: "1", voucherType: "RECEIPT", direction: "IN", amount: 504_109, transactionDate: "2026-12-03", voucherNumber: "RCV-2026-0001" },
  { id: "2", voucherType: "PAYMENT", direction: "OUT", amount: 511_614, transactionDate: "2026-12-10", voucherNumber: "PAY-2026-0001" },
  { id: "3", voucherType: "PAYMENT", direction: "OUT", amount: 500, transactionDate: "2026-12-12", voucherNumber: "PAY-2026-0002" },
  { id: "4", voucherType: "TRANSFER", direction: "OUT", amount: 3_000, transactionDate: "2026-12-15", voucherNumber: "TRF-2026-0001" },
  { id: "5", voucherType: "RECEIPT", direction: "IN", amount: 3_000, transactionDate: "2026-12-15", voucherNumber: "TRF-2026-0001" },
  { id: "6", voucherType: "RECEIPT", direction: "IN", amount: 8_005, transactionDate: "2026-12-20", voucherNumber: "RCV-2026-0002", reversedTransactionId: "x" },
];

describe("the activity tab lists the movement the cards count", () => {
  it("every movement is a row, transfers and reversals included", () => {
    const rows = buildCashLedger(movements, LABELS);
    expect(rows).toHaveLength(movements.length);
    expect(rows.map((r) => r.label)).toContain("تحويل بين خزينتين");
    expect(rows.some((r) => r.label === "عكس إذن استلام نقدية")).toBe(true);
  });

  it("its totals are the cards' totals, by construction", () => {
    const rows = buildCashLedger(movements, LABELS);
    const totals = cashLedgerTotals(rows);
    const inSum = movements.filter((m) => m.direction === "IN").reduce((s, m) => s + m.amount, 0);
    const outSum = movements.filter((m) => m.direction === "OUT").reduce((s, m) => s + m.amount, 0);
    expect(totals.in).toBe(inSum);
    expect(totals.out).toBe(outSum);
    expect(totals.net).toBe(inSum - outSum);
    // The 500 the tester said was missing is a row of its own.
    expect(rows.filter((r) => r.amount === 500 && r.direction === "OUT")).toHaveLength(1);
  });

  it("the route hands the tab the rows the cards are summed from", () => {
    const route = readFileSync("src/app/api/companies/[id]/report/route.ts", "utf8");
    // `cashMovements` is what totalIn/totalOut add up; the tab must read it too.
    expect(route).toMatch(/transactions:\s*cashMovements/);
    expect(route).not.toMatch(/transactions:\s*activeTreasuryTxs/);
  });

  it("the tab says what it lists", () => {
    const page = readFileSync("src/app/(dashboard)/companies/[id]/report/page.tsx", "utf8");
    expect(page).toContain("reports.activityLedgerScope");
    expect(page).toContain("buildCashLedger(report?.treasury?.transactions");
  });
});
