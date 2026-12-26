import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * رصيد العميل بيتقرأ من مكان واحد.
 *
 * Two things have to stay true for the money on the customers list:
 *  - the row's balance comes from `loadCustomerBalances`, not from the raw
 *    column the route happened to select;
 *  - a company-scoped reader sees his own company's figure, which is what stops
 *    one company reading another's money.
 *
 * Both are asserted on the response, not on the source text.
 */
const db = vi.hoisted(() => ({
  customer: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
  customerLedger: { groupBy: vi.fn(), findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
  company: { findMany: vi.fn() },
  salesOrder: { findMany: vi.fn() },
  customerPayment: { findMany: vi.fn() },
  returnTransaction: { findMany: vi.fn() },
  settlement: { findMany: vi.fn() },
  treasuryTransaction: { findMany: vi.fn() },
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    customer: db.customer,
    customerLedger: db.customerLedger,
    company: db.company,
    salesOrder: db.salesOrder,
    customerPayment: db.customerPayment,
    returnTransaction: db.returnTransaction,
    settlement: db.settlement,
    treasuryTransaction: db.treasuryTransaction,
  },
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requireAction,
  requireAnyAction: db.requireAction,
}));

import { GET } from "@/app/api/customers/route";

const actor = {
  id: "u1",
  role: "GENERAL_MANAGER",
  companyId: null as string | null,
  permissions: {
    roleId: "role-gm",
    roleKey: "GENERAL_MANAGER",
    isSystem: true,
    pages: new Set(["customers"]),
    actions: new Set(["customers:view"]),
    fromDatabase: true,
  },
};

const row = {
  id: "c1",
  name: "مؤمن",
  phone: "0100",
  code: null,
  remainingDebt: 500,
  isActive: true,
  lastPaymentDate: null,
  ledgers: [{ companyId: "co1", balance: 700 }],
};

describe("the customers list reads the balance one way", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.requirePageAccess.mockResolvedValue(actor);
    db.requireAction.mockResolvedValue(actor);
    db.customer.findMany.mockResolvedValue([row]);
    db.customer.count.mockResolvedValue(1);
    db.customer.aggregate.mockResolvedValue({ _sum: { remainingDebt: 500 }, _count: { _all: 1 } });
    db.customerLedger.groupBy.mockResolvedValue([]);
    // The company-scoped path reads the money from the ledger rows instead.
    db.customerLedger.aggregate.mockResolvedValue({ _sum: { balance: 700 }, _count: { _all: 1 } });
    db.customerLedger.count.mockResolvedValue(1);
    db.customerLedger.findMany.mockResolvedValue([{ companyId: "co1", balance: 700 }]);
    db.company.findMany.mockResolvedValue([{ id: "co1", name: "co", nameAr: "شركة" }]);
    // One unpaid invoice of 200: the documents prove 200, the card says 500.
    db.salesOrder.findMany.mockResolvedValue([
      { customerId: "c1", companyId: "co1", total: 200, paymentMethod: "CREDIT", tradeInTotal: 0, status: "CONFIRMED" },
    ]);
    db.customerPayment.findMany.mockResolvedValue([]);
    db.returnTransaction.findMany.mockResolvedValue([]);
    db.settlement.findMany.mockResolvedValue([]);
    db.treasuryTransaction.findMany.mockResolvedValue([]);
  });

  it("shows the reader's balance and the gap beside it", async () => {
    const res = await GET(new Request("http://localhost/api/customers?page=1&pageSize=25"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { remainingDebt: number; balanceMovements?: number; balanceDifference?: number }[] };
    const first = body.items[0];
    // 500 is the card; 200 is what his documents prove; the gap is −300.
    expect(first.remainingDebt).toBe(500);
    expect(first.balanceMovements).toBe(200);
    expect(first.balanceDifference).toBe(-300);
  });

  it("gives a company-scoped reader his own company's figure, not the group total", async () => {
    db.requirePageAccess.mockResolvedValue({
      ...actor,
      role: "COMPANY_MANAGER",
      companyId: "co1",
      permissions: { ...actor.permissions, roleKey: "COMPANY_MANAGER" },
    });
    const res = await GET(new Request("http://localhost/api/customers?page=1&pageSize=25&companyId=co1"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: Record<string, unknown>[] };
    const first = body.items[0];
    expect(first.remainingDebt).toBe(700);
    expect(first).not.toHaveProperty("totalDebt");
    expect(first).not.toHaveProperty("creditLimit");
    // The group-wide gap is not his company's question, so it is not sent.
    expect(first).not.toHaveProperty("balanceDifference");
  });
});
