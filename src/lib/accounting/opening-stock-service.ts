import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";

/**
 * Post the value of opening stock that arrived after the opening entry.
 *
 * A company posts its opening balances and then brings goods in from the stock
 * screen, which writes an OPENING_IN movement. Those units sit on the shelf with
 * no value in the ledger. One entry per product, each carrying the product as its
 * referenceId, which is what makes a second click harmless.
 *
 * It lives here so the preview can run the same function inside a transaction it
 * throws away.
 */
export const OPENING_STOCK_REF = "OPENING_BALANCE_STOCK";

export interface OpeningStockCandidate {
  productId: string;
  productName: string;
  quantity: number;
  unitCost: number;
  value: number;
}

export async function openingStockCandidates(
  companyId: string,
  db: typeof prisma = prisma,
): Promise<{ candidates: OpeningStockCandidate[]; alreadyPosted: Set<string> }> {
  const [rows, entries] = await Promise.all([
    db.stockMovement.findMany({
      where: { warehouse: { companyId } },
      select: { productId: true, quantity: true, movementType: true },
    }),
    db.journalEntry.findMany({
      where: { companyId, referenceType: OPENING_STOCK_REF },
      select: { referenceId: true },
    }),
  ]);
  const alreadyPosted = new Set(entries.map((entry) => entry.referenceId ?? "").filter(Boolean));
  const realMoved = new Set(rows.filter((row) => row.movementType !== "OPENING_IN").map((row) => row.productId));
  const openingQty = new Map<string, number>();
  for (const row of rows) {
    if (row.movementType !== "OPENING_IN" || realMoved.has(row.productId)) continue;
    openingQty.set(row.productId, (openingQty.get(row.productId) ?? 0) + Number(row.quantity ?? 0));
  }
  const ids = [...openingQty.keys()].filter((id) => !alreadyPosted.has(id));
  if (ids.length === 0) return { candidates: [], alreadyPosted };

  const products = await db.product.findMany({
    where: { id: { in: ids }, companyId },
    select: { id: true, name: true, purchasePrice: true },
  });
  const candidates = products
    .map((product) => {
      const quantity = openingQty.get(product.id) ?? 0;
      const unitCost = Number(product.purchasePrice ?? 0);
      return {
        productId: product.id,
        productName: product.name,
        quantity,
        unitCost,
        value: Math.round(unitCost * quantity * 100) / 100,
      };
    })
    .filter((candidate) => candidate.value > 0);
  return { candidates, alreadyPosted };
}

export async function postOpeningStock(input: {
  companyId: string;
  productIds?: unknown;
  client?: typeof prisma;
}): Promise<OpeningStockCandidate[]> {
  const runOn = async (tx: AuditTx) => {
    const inventory = await resolveAccountId(tx, input.companyId, "INVENTORY");
    const equity = await tx.account.findFirst({ where: { companyId: input.companyId, code: "3900" }, select: { id: true } });
    if (!equity) {
      throw new AccountingError(
        "حساب «3900 أرصدة افتتاحية» مش موجود في دليل الحسابات، فمفيش حساب يتقفل عليه القيد.",
        "OPENING_EQUITY_ACCOUNT_MISSING",
        400,
      );
    }
    const only = Array.isArray(input.productIds)
      ? new Set(input.productIds.filter((id: unknown): id is string => typeof id === "string" && id.length > 0))
      : null;
    const { candidates } = await openingStockCandidates(input.companyId, tx as unknown as typeof prisma);
    const target = candidates.filter((candidate) => !only || only.has(candidate.productId));
    const posted: OpeningStockCandidate[] = [];
    for (const candidate of target) {
      await postJournalEntry(tx, {
        companyId: input.companyId,
        date: new Date(),
        description: `قيمة مخزون افتتاحي غير مرحّل — ${candidate.productName}`,
        referenceType: OPENING_STOCK_REF,
        referenceId: candidate.productId,
        lines: [
          { accountId: inventory, debit: candidate.value, credit: 0 },
          { accountId: equity.id, debit: 0, credit: candidate.value },
        ],
      });
      posted.push(candidate);
    }
    return posted;
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
