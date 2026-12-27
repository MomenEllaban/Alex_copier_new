/**
 * كشف النشاط (صادر ووارد) — سطر لكل حركة نقدية على خزائن الشركة.
 *
 * The tab sits under three cards that count the company's posted treasury
 * vouchers, and it used to be built from a different set: it dropped transfers
 * and reversed pairs, and it also listed sales, purchases, expenses and
 * settlements — so on a month whose movement was transfers and reversals it read
 * «لا توجد بيانات» under a card counting 512,114, and on any other month its
 * footer total was not the card's total.
 *
 * It now lists exactly the rows the cards add up, one row per voucher, and its
 * totals are those rows' sums, so the tab and the cards cannot disagree.
 */
export type CashMovementInput = {
  id: string;
  voucherNumber?: string | null;
  voucherType?: string | null;
  direction: string;
  amount: number;
  transactionDate?: string | Date | null;
  description?: string | null;
  reversedTransactionId?: string | null;
  customer?: { name?: string | null } | null;
  supplier?: { name?: string | null } | null;
  employee?: { fullName?: string | null; fullNameAr?: string | null } | null;
  investor?: { name?: string | null } | null;
  contract?: { contractNumber?: string | null } | null;
};

export type CashLedgerRow = {
  id: string;
  kind: "TREASURY";
  direction: "IN" | "OUT";
  date: string | Date | null;
  label: string;
  detail: string;
  amount: number;
};

export type CashLedgerLabels = {
  receipt: string;
  payment: string;
  transfer: string;
  reversal: string;
  contract: (contractNumber: string) => string;
};

/** The party the voucher names, if it names one. */
function partyOf(movement: CashMovementInput, labels: CashLedgerLabels): string {
  return (
    movement.customer?.name ||
    movement.supplier?.name ||
    movement.employee?.fullNameAr ||
    movement.employee?.fullName ||
    movement.investor?.name ||
    (movement.contract?.contractNumber ? labels.contract(movement.contract.contractNumber) : "") ||
    ""
  );
}

export function buildCashLedger(
  movements: CashMovementInput[],
  labels: CashLedgerLabels,
): CashLedgerRow[] {
  return movements
    .map((movement) => {
      const isTransfer = movement.voucherType === "TRANSFER";
      const base = isTransfer
        ? labels.transfer
        : movement.direction === "IN"
          ? labels.receipt
          : labels.payment;
      // A reversal is a movement too — the money went through the box — and the
      // voucher's own description already says «عكس إذن …», so the row carries it
      // instead of hiding the row.
      const label = movement.reversedTransactionId ? `${labels.reversal} ${base}` : base;
      return {
        id: `treasury-${movement.id}`,
        kind: "TREASURY" as const,
        direction: movement.direction === "IN" ? ("IN" as const) : ("OUT" as const),
        date: movement.transactionDate ?? null,
        label,
        detail: [movement.voucherNumber, partyOf(movement, labels), movement.description]
          .filter(Boolean)
          .join(" — "),
        amount: Number(movement.amount) || 0,
      };
    })
    .sort((a, b) => new Date(b.date ?? 0).getTime() - new Date(a.date ?? 0).getTime());
}

/** The tab's own footer: the sum of the rows it shows. */
export function cashLedgerTotals(rows: CashLedgerRow[]): { in: number; out: number; net: number } {
  const inSum = rows.filter((row) => row.direction === "IN").reduce((sum, row) => sum + row.amount, 0);
  const outSum = rows.filter((row) => row.direction === "OUT").reduce((sum, row) => sum + row.amount, 0);
  return { in: Math.round(inSum * 100) / 100, out: Math.round(outSum * 100) / 100, net: Math.round((inSum - outSum) * 100) / 100 };
}
