import { describe, expect, it } from "vitest";
import { deriveCustomerBalance } from "@/lib/customer-balance";

/**
 * رصيد العميل من مصدر واحد.
 *
 * Four numbers claimed to be the same balance: the stored
 * `Customer.remainingDebt`, `CustomerLedger.balance`, the movements, and account
 * 1100. On production they agree today — the seven real customers' cards add up
 * to 44,450, exactly the debit on 1100 — but nothing kept them agreeing.
 *
 * The arithmetic here is `buildCustomerStatement`'s opening rule, copied: a
 * customer with no movements at all carries the card as his opening balance, so
 * he never reads as drifted. It is tested on its own because it is the rule the
 * list and the statement have to share; the reader's movement set is not the
 * statement's yet, and `customer-balance.ts` says so.
 */
describe("the balance arithmetic matches the statement", () => {
  /**
   * The seven real customers, read from the production branch on 26/12: their
   * cards, and the closing balance of each one's statement. They are equal, and
   * none of the seven has a single movement, so the statement is their opening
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

  it("still totals 44,450, the debit the data agent read on account 1100", () => {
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
