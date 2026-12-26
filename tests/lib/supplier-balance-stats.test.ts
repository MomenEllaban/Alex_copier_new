import { describe, expect, it } from "vitest";
import { supplierBalanceStats } from "@/lib/supplier-balance-stats";

/**
 * «صافي المشتريات» مش رصيد المورد.
 *
 * The purchases card read 711,000 above «0 فاتورة». The sum fell back to the
 * supplier's balance when he had no purchase figure, so a supplier carrying only
 * an opening balance was counted as purchases. The number was real; the label was
 * the lie.
 */
describe("the supplier balances figures", () => {
  it("counts only purchase documents as purchases", () => {
    const stats = supplierBalanceStats([
      { balance: 711_000, totalPurchases: 0, ordersCount: 0 },
    ]);
    expect(stats.totalPurchases).toBe(0);
    expect(stats.ordersCount).toBe(0);
    // The payable is still on the screen, on its own card.
    expect(stats.totalDue).toBe(711_000);
  });

  it("adds real purchases up", () => {
    const stats = supplierBalanceStats([
      { balance: 500, totalPurchases: 1_200, ordersCount: 2 },
      { balance: 0, totalPurchases: 800, ordersCount: 1 },
    ]);
    expect(stats.totalPurchases).toBe(2_000);
    expect(stats.ordersCount).toBe(3);
  });

  it("falls back to the order list for the count, never to the balance", () => {
    const stats = supplierBalanceStats([{ balance: 9_000, purchaseOrders: [{}, {}] }]);
    expect(stats.ordersCount).toBe(2);
    expect(stats.totalPurchases).toBe(0);
  });
});
