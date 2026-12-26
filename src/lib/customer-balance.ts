import { prisma } from "@/lib/prisma";
import { buildCustomerCompanyBalances, type CompanyBalance } from "@/lib/customer-company-balance";

/**
 * A customer's balance, read one way for the list.
 *
 * The audit found four figures claiming to be the same balance: the stored
 * `Customer.remainingDebt` column, `CustomerLedger.balance`, the movements, and
 * account 1100 (audit item 1.6). They agreed when read on 26/12 — the cards added
 * up to 44,450, the debit on 1100 — but nothing kept them agreeing, and that
 * figure is that night's reading, not a live claim.
 *
 * What this reader does, exactly: it reads `Customer.remainingDebt` (the stored
 * column, which is what the receipt journal splits to 1100 and 2102) and adds
 * what `buildCustomerCompanyBalances` counts from his documents, so the row can
 * show the gap. It does NOT replace the statement: `buildCustomerStatement`
 * builds its own movement set, and the two sets are not the same — the statement
 * pushes every settlement regardless of status and counts the
 * MAINTENANCE_CONTRACT and RENTAL treasury parties, while the company-balance
 * builder filters settlements by status. So the gap this row prints is the gap
 * against that builder's set, and a customer can read a difference of zero here
 * while his statement prints one. Until the statement and this reader are built
 * from one movement builder, do not read this number as "the statement's number".
 *
 * The arithmetic below is the statement's opening rule copied over (no movements
 * at all means the card is the opening balance), which is why a customer who
 * simply carries a balance does not read as drifted here either.
 */
export interface CustomerBalance {
  customerId: string;
  /** The figure every screen shows: what the books carry for him. */
  balance: number;
  /** The opening figure the statement starts from: the card, when he has no movements. */
  opening: number;
  /** What his invoices, payments, returns and settlements add up to. */
  movements: number;
  /** opening + movements: what his own documents say he owes. */
  statementClosing: number;
  /** statementClosing − balance. Zero for a clean customer; anything else is drift. */
  difference: number;
  /** True when he has no movements at all, so the balance IS the opening card. */
  openingOnly: boolean;
  byCompany: CompanyBalance[];
  /** Part of the balance no company's movements explain. */
  unallocated: number;
}

function round2(value: number): number {
  return Math.round(Number(value || 0) * 100) / 100;
}

/**
 * The arithmetic, on its own so it can be tested without a database.
 *
 * It is `buildCustomerStatement`'s rule, copied rather than re-derived: with no
 * movement rows at all the card is the opening balance and the statement closes
 * on it, so there is nothing to reconcile and no difference to print. With
 * movements the statement starts from zero and any gap between its closing and
 * the card is a difference of its own.
 */
export function deriveCustomerBalance(
  card: number,
  movementTotal: number,
  movementRowCount: number,
): { opening: number; movements: number; statementClosing: number; difference: number; openingOnly: boolean } {
  const balance = round2(Number(card || 0));
  const movements = round2(Number(movementTotal || 0));
  const openingOnly = Number(movementRowCount || 0) === 0;
  const opening = openingOnly ? balance : 0;
  const statementClosing = round2(opening + movements);
  return { opening, movements, statementClosing, difference: round2(statementClosing - balance), openingOnly };
}

/**
 * Balances for a batch of customers, in five queries rather than one per row.
 *
 * `remainingDebt` is read here on purpose: it is the figure the receipt journal
 * posts against, so it is the one the ledger holds.
 */
export async function loadCustomerBalances(
  customerIds: string[],
): Promise<Map<string, CustomerBalance>> {
  const result = new Map<string, CustomerBalance>();
  const ids = [...new Set(customerIds.filter(Boolean))];
  if (ids.length === 0) return result;

  const rows = await prisma.customer.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      remainingDebt: true,
      companyId: true,
      ledgers: { select: { companyId: true } },
    },
  });

  const split = await buildCustomerCompanyBalances(
    rows.map((row) => ({
      id: row.id,
      remainingDebt: row.remainingDebt ?? 0,
      companyId: row.companyId ?? null,
      ledgerCompanyIds: (row.ledgers ?? []).map((ledger) => ledger.companyId).filter((id): id is string => Boolean(id)),
    })),
  );

  for (const row of rows) {
    const card = round2(Number(row.remainingDebt ?? 0));
    const computed = split.get(row.id);
    const derived = deriveCustomerBalance(card, computed?.movementTotal ?? 0, computed?.movementRowCount ?? 0);
    result.set(row.id, {
      customerId: row.id,
      balance: card,
      opening: derived.opening,
      movements: derived.movements,
      statementClosing: derived.statementClosing,
      difference: derived.difference,
      openingOnly: derived.openingOnly,
      byCompany: computed?.byCompany ?? [],
      unallocated: computed?.unallocated ?? 0,
    });
  }
  return result;
}

/** One customer's balance, for a detail screen or a delete guard. */
export async function loadCustomerBalance(customerId: string): Promise<CustomerBalance | null> {
  const balances = await loadCustomerBalances([customerId]);
  return balances.get(customerId) ?? null;
}
