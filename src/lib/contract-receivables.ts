import type { Prisma } from "@/generated/prisma/client";
import { postJournalEntry, resolveAccountId } from "@/lib/accounting/journal";

/**
 * مستحقات عقد الإيجار الآجل.
 *
 * A rent contract paid «آجل» used to recognise nothing until money arrived: the
 * customer owed a year of rent, and both his balance and the revenue account
 * read zero. The contract's value is now recognised once, on the day the
 * contract starts — مدين العملاء / دائن إيراد التعاقد — and falls due on the
 * customer over the contract's billing cycles. What is collected later settles
 * that receivable instead of creating a second revenue.
 *
 * Three rules hold this together:
 *   1. The schedule is a pure function of the contract's dates, cycle and value,
 *      so it can be rebuilt from the contract at any time without drifting.
 *   2. The cycles always add up to the contract's value exactly: the last one
 *      carries the rounding remainder.
 *   3. Nothing paid is stored on a cycle. What was collected is read from the
 *      receipts posted against the contract and allocated oldest cycle first, so
 *      the schedule can never disagree with the treasury.
 */

export type BillingCycleValue = "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "YEARLY";

export interface ScheduleRow {
  sequence: number;
  dueDate: Date;
  amount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** How many months one billing cycle covers. */
const CYCLE_MONTHS: Record<BillingCycleValue, number> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  HALF_YEARLY: 6,
  YEARLY: 12,
};

/** The day-of-month a contract starts on, kept for every cycle it falls due. */
function addMonths(date: Date, months: number): Date {
  const day = date.getDate();
  const shifted = new Date(date.getTime());
  shifted.setDate(1);
  shifted.setMonth(shifted.getMonth() + months);
  const lastDayOfMonth = new Date(shifted.getFullYear(), shifted.getMonth() + 1, 0).getDate();
  shifted.setDate(Math.min(day, lastDayOfMonth));
  return shifted;
}

/**
 * The cycles a contract falls due in, from its start date to its end date.
 *
 * The first cycle falls due on the start date: the rent for the coming month is
 * due when the month begins, which is what «آجل» means here — the customer owes
 * it from day one. A contract that runs a few days past a cycle still gets that
 * cycle, because the rent for it is owed.
 */
export function buildInstallmentSchedule(input: {
  startDate: Date;
  endDate: Date;
  billingCycle: BillingCycleValue;
  value: number;
}): ScheduleRow[] {
  const value = round2(input.value);
  if (!(value > 0)) return [];

  const step = CYCLE_MONTHS[input.billingCycle] ?? 1;
  const dueDates: Date[] = [];
  for (let month = 0; ; month += step) {
    const due = addMonths(input.startDate, month);
    if (due.getTime() > input.endDate.getTime()) break;
    dueDates.push(due);
    // A guard against a bad cycle value turning this into an endless loop.
    if (dueDates.length > 600) break;
  }
  if (dueDates.length === 0) dueDates.push(new Date(input.startDate.getTime()));

  const each = round2(value / dueDates.length);
  const rows = dueDates.map((dueDate, index) => ({
    sequence: index + 1,
    dueDate,
    amount: each,
  }));
  // The last cycle carries whatever the rounding left over, so the schedule adds
  // up to the contract's value to the piaster.
  const allocated = round2(rows.reduce((sum, row) => sum + row.amount, 0));
  const remainder = round2(value - allocated);
  rows[rows.length - 1].amount = round2(rows[rows.length - 1].amount + remainder);
  return rows;
}

/** The reference the contract's recognition entry carries. */
export const CONTRACT_RECEIVABLE_REFERENCE = "ContractReceivable";

/**
 * Recognises a deferred rent contract and writes its schedule.
 *
 * Runs inside the caller's transaction, so a contract that fails to recognise
 * never exists half-written. A cash contract is untouched: its money arrives
 * with the contract, and there is nothing to owe.
 */
export async function postContractReceivable(
  tx: Prisma.TransactionClient,
  contract: {
    id: string;
    contractNumber: string;
    companyId: string | null;
    contractType: string;
    paymentMethod: string;
    startDate: Date;
    endDate: Date;
    billingCycle: BillingCycleValue;
    value: number;
  },
): Promise<boolean> {
  if (contract.contractType !== "RENTAL") return false;
  if (contract.paymentMethod !== "CREDIT") return false;
  if (!contract.companyId) return false;
  const value = round2(contract.value);
  if (!(value > 0)) return false;

  const receivable = await resolveAccountId(tx, contract.companyId, "CUSTOMER_RECEIVABLE");
  const revenue = await resolveAccountId(tx, contract.companyId, "SALES_REVENUE");

  await postJournalEntry(tx, {
    companyId: contract.companyId,
    // The rent is owed from the day the contract starts, not from the day it is
    // collected, so the entry carries the contract's start date.
    date: contract.startDate,
    description: `إيجار مستحق — عقد ${contract.contractNumber}`,
    referenceType: CONTRACT_RECEIVABLE_REFERENCE,
    referenceId: contract.id,
    uniquePerReference: true,
    lines: [
      { accountId: receivable, debit: value },
      { accountId: revenue, credit: value },
    ],
  });

  const rows = buildInstallmentSchedule({
    startDate: contract.startDate,
    endDate: contract.endDate,
    billingCycle: contract.billingCycle,
    value,
  });
  if (rows.length > 0) {
    await tx.contractInstallment.deleteMany({ where: { contractId: contract.id } });
    await tx.contractInstallment.createMany({
      data: rows.map((row) => ({
        contractId: contract.id,
        companyId: contract.companyId,
        sequence: row.sequence,
        dueDate: row.dueDate,
        amount: row.amount,
      })),
    });
  }
  return true;
}

/**
 * What has actually been collected against a contract, and how it falls on the
 * cycles: oldest cycle first, because that is the order the money is owed in.
 */
export function allocateCollections(
  rows: Array<{ sequence: number; dueDate: Date; amount: number }>,
  collected: number,
): Array<{ sequence: number; dueDate: Date; amount: number; paid: number; remaining: number }> {
  let left = round2(Math.max(0, collected));
  return [...rows]
    .sort((a, b) => a.sequence - b.sequence)
    .map((row) => {
      const paid = round2(Math.min(row.amount, left));
      left = round2(left - paid);
      return { ...row, paid, remaining: round2(row.amount - paid) };
    });
}
