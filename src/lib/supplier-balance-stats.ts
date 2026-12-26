/**
 * The three figures on the supplier balances screen, read honestly.
 *
 * The purchases card said «صافي المشتريات 711,000» above «0 فاتورة». The sum
 * fell back to the supplier's balance when he had no purchase figure, so a
 * supplier who carries only an opening balance was counted as purchases — the
 * number was real, the label was a lie, and an accountant reading the two cards
 * together would think he had bought 711,000 worth of goods with no invoices.
 *
 * A purchases figure is the sum of purchase documents and nothing else. When
 * there are none it is zero, and the balance card beside it says what he is owed.
 */
export interface SupplierStatsInput {
  balance?: number | null;
  totalPurchases?: number | null;
  ordersCount?: number | null;
  purchaseOrders?: unknown[] | null;
  returnsTotal?: number | null;
}

export function supplierBalanceStats(rows: SupplierStatsInput[]) {
  return {
    count: rows.length,
    totalDue: rows.reduce((sum, row) => sum + (row.balance || 0), 0),
    // No fallback to `balance`: a payable is not a purchase.
    totalPurchases: rows.reduce((sum, row) => sum + (row.totalPurchases || 0), 0),
    ordersCount: rows.reduce((sum, row) => sum + (row.ordersCount || row.purchaseOrders?.length || 0), 0),
    returnsTotal: rows.reduce((sum, row) => sum + (row.returnsTotal || 0), 0),
  };
}

/**
 * The purchases column, on the screen, in the print view and in the file.
 *
 * All three read this so they cannot disagree with each other or with the card
 * above them. A supplier who carries only an opening balance has no purchases,
 * and the column shows zero rather than borrowing his payable.
 */
export function supplierPurchasesCell(row: SupplierStatsInput): number {
  return row.totalPurchases || 0;
}

/** The same figure as the exported file writes it: empty when there is none. */
export function supplierPurchasesExport(row: SupplierStatsInput): string {
  return row.totalPurchases == null ? "" : String(row.totalPurchases);
}
