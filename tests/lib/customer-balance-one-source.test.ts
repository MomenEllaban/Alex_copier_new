import { describe, expect, it } from "vitest";
import { deriveCustomerBalance } from "@/lib/customer-balance";

/**
 * رصيد العميل من مصدر واحد.
 *
 * Four numbers claimed to be the same balance: the stored
 * `Customer.remainingDebt`, `CustomerLedger.balance`, the movements, and account
 * 1100. They agreed when read on 26/12 — the customers carrying a balance added
 * up to 44,450, the debit on 1100 — but nothing kept them agreeing, and the
 * figures below are that reading, not a live claim.
 *
 * The arithmetic here is `buildCustomerStatement`'s opening rule, copied: a
 * customer with no movements at all carries the card as his opening balance, so
 * he never reads as drifted. It is tested on its own because it is the rule the
 * list and the statement have to share; the reader's movement set is not the
 * statement's yet, and `customer-balance.ts` says so.
 */
describe("the balance arithmetic matches the statement", () => {
  /**
   * The customers carrying a balance, read from the production branch on the
   * night of 26/12 (the database has moved since — this is a fixed sample, not a
   * live claim). Their cards and their statements' closing balances were equal,
   * and none of them had a single movement, so the statement was the opening
   * card alone.
   */
  const production = [
    { name: "customer 1", card: 4500 },
    { name: "customer 2", card: 2000 },
    { name: "customer 3", card: 0 },
    { name: "customer 4", card: 3500 },
    { name: "customer 5", card: 4200 },
    { name: "customer 6", card: 8500 },
    { name: "customer 7", card: 21750 },
  ];

  it("shows every one of them the same number the books already carry", () => {
    for (const customer of production) {
      const derived = deriveCustomerBalance(customer.card, 0, 0);
      expect(derived.statementClosing, customer.name).toBe(customer.card);
      expect(derived.difference, customer.name).toBe(0);
      expect(derived.openingOnly, customer.name).toBe(true);
    }
  });

  it("totals 44,450, the debit read on account 1100 that night", () => {
    const total = production.reduce((sum, customer) => sum + deriveCustomerBalance(customer.card, 0, 0).statementClosing, 0);
    expect(total).toBe(44450);
  });

  it("shows the gap as its own number when the movements disagree with the card", () => {
    // An opening card of 1,000 and one unpaid invoice of 300: the documents
    // close on 300, the card says 1,000, and the 700 is drift — printed, never
    // folded in.
    const derived = deriveCustomerBalance(1000, 300, 1);
    expect(derived.opening).toBe(0);
    expect(derived.statementClosing).toBe(300);
    expect(derived.difference).toBe(-700);
  });

  it("does not call a customer with no movements drifted", () => {
    // The phantom difference the statement already had to fix: a customer who
    // simply carries a balance is not a customer whose numbers disagree.
    expect(deriveCustomerBalance(4500, 0, 0).difference).toBe(0);
  });

  it("treats movements that net to zero as movements, not as an opening card", () => {
    const derived = deriveCustomerBalance(4500, 0, 2);
    expect(derived.openingOnly).toBe(false);
    expect(derived.opening).toBe(0);
    expect(derived.difference).toBe(-4500);
  });
});
