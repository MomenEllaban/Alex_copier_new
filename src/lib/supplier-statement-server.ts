import { prisma } from "@/lib/prisma";
import { buildSupplierStatement, type SupplierStatement } from "@/lib/supplier-statement";

/**
 * A supplier's statement, loaded once for every screen that shows it.
 *
 * The voucher screen, the purchase form, the suppliers list and the printed
 * statement all have to read the same number: a supplier carried in the imported
 * جملة آلات ledger showed 342,000 in his statement and 0 in the list, because
 * only the statement knew about that ledger. This is the one place the statement
 * is assembled from the database, so no caller can drift.
 */
export interface LoadedSupplierStatement {
  supplier: { id: string; name: string; companyId: string | null };
  statement: SupplierStatement;
}

/** A voucher that has been reversed, and the reversal itself, are both out. */
function activeNonReversedIds<T extends { id: string; reversedTransactionId: string | null }>(rows: T[]): T[] {
  const reversedTargets = new Set(
    rows.map((r) => r.reversedTransactionId).filter((id): id is string => Boolean(id)),
  );
  return rows.filter((r) => !r.reversedTransactionId && !reversedTargets.has(r.id));
}

export async function loadSupplierStatement(
  supplierId: string,
  locale: string = "ar",
): Promise<LoadedSupplierStatement | null> {
  const supplier = await prisma.supplier.findUnique({
    where: { id: supplierId },
    select: { id: true, name: true, companyId: true },
  });
  if (!supplier) return null;

  const [orders, returns, supplierLedgers, payments, treasuryTxs] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: { supplierId },
      select: {
        id: true,
        supplierId: true,
        companyId: true,
        status: true,
        total: true,
        orderDate: true,
        createdAt: true,
        notes: true,
        paymentMethod: true,
        paidAmount: true,
        orderNumber: true,
        paymentStatus: true,
        discountAmount: true,
      },
    }),
    prisma.returnTransaction.findMany({
      where: { supplierId, status: { in: ["APPROVED", "COMPLETED"] } },
      select: {
        id: true,
        supplierId: true,
        purchaseOrderId: true,
        total: true,
        status: true,
        createdAt: true,
        returnNumber: true,
      },
    }),
    // What the books carry for him before his first invoice: the voucher screen
    // must suggest the same balance the statement shows.
    prisma.supplierLedger.findMany({
      where: { supplierId },
      select: { balance: true },
    }),
    prisma.supplierPayment.findMany({
      where: { supplierId },
      select: {
        id: true,
        supplierId: true,
        companyId: true,
        purchaseOrderId: true,
        amount: true,
        paymentDate: true,
        paymentMethod: true,
        docNumber: true,
        notes: true,
        createdAt: true,
      },
    }),
    prisma.treasuryTransaction.findMany({
      where: { supplierId, partyType: "SUPPLIER", status: "POSTED" },
      select: {
        id: true,
        companyId: true,
        voucherType: true,
        voucherNumber: true,
        amount: true,
        transactionDate: true,
        description: true,
        reversedTransactionId: true,
        createdAt: true,
      },
    }),
  ]);

  // Cash received from the supplier is money going back to him, so it reads as a
  // negative payment — the same sign the statement uses.
  const treasuryReceipts = activeNonReversedIds(treasuryTxs)
    .filter((t) => t.voucherType === "RECEIPT")
    .map((t) => ({
      id: `treasury-${t.id}`,
      supplierId: supplier.id,
      companyId: t.companyId,
      purchaseOrderId: null,
      amount: -t.amount,
      paymentDate: t.transactionDate,
      paymentMethod: "RECEIPT",
      docNumber: t.voucherNumber,
      notes: `استلام نقدية من المورد: ${t.description}`,
      createdAt: t.createdAt,
    }));

  const statement = buildSupplierStatement(
    supplier.id,
    orders.map((o) => ({
      ...o,
      orderDate: o.orderDate?.toISOString() ?? null,
      createdAt: o.createdAt.toISOString(),
    })),
    returns.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    supplier.name,
    [...payments, ...treasuryReceipts],
    locale,
    -supplierLedgers.reduce((sum, row) => sum + Number(row.balance || 0), 0),
  );

  return { supplier, statement };
}
