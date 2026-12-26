/**
 * One value per cell on the workshop day screen (T11).
 *
 * Money in is classified by its revenue type, money out by its expense
 * category. The cell used to print both at once, so a row read «بدون تصنيف»
 * next to «خدمة ورشة» and looked like it had no classification at all.
 */
export interface WorkshopClassificationInput {
  direction: string;
  revenueType?: string | null;
  categoryName?: string | null;
}

export interface WorkshopClassificationLabels {
  serviceRevenue: string;
  cashCollection: string;
  otherIncome: string;
  noCategory: string;
}

export function workshopClassificationLabel(
  tx: WorkshopClassificationInput,
  labels: WorkshopClassificationLabels,
): string {
  if (tx.direction === "IN") {
    if (tx.revenueType === "SERVICE_REVENUE") return labels.serviceRevenue;
    if (tx.revenueType === "CASH_COLLECTION") return labels.cashCollection;
    if (tx.revenueType) return labels.otherIncome;
    return labels.noCategory;
  }
  return tx.categoryName || labels.noCategory;
}
