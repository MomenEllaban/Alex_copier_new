import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  customer: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
  customerLedger: { groupBy: vi.fn() },
  company: { findMany: vi.fn() },
  // The row's balance is read through `loadCustomerBalances`, which reads the
  // documents behind it. A customer with no movements is the ordinary case.
  salesOrder: { findMany: vi.fn() },
  customerPayment: { findMany: vi.fn() },
  returnTransaction: { findMany: vi.fn() },
  settlement: { findMany: vi.fn() },
  treasuryTransaction: { findMany: vi.fn() },
  requireAuth: vi.fn(),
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
  requireAuth: db.requireAuth,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requireAction,
}));

import { GET } from "@/app/api/customers/route";

// The route checks the debt permission against the permissions the page guard
// already resolved, so the actor carries them the way requirePageAccess does.
const gmPerms = {
  roleId: "role-gm",
  roleKey: "GENERAL_MANAGER",
  isSystem: true,
  pages: new Set(["customers"]),
  actions: new Set(["customers:view"]),
  fromDatabase: true,
};
const actor = { id: "u1", role: "GENERAL_MANAGER", permissions: gmPerms };
const row = { id: "c1", name: "مؤمن", phone: "0100", remainingDebt: 500, statementToken: "tok", statementTokenExpiresAt: null };

function call(query: string) {
  return GET(new Request(`http://localhost/api/customers${query}`));
}

describe("customers list — server-side paging", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.requireAuth.mockResolvedValue(actor);
    db.requirePageAccess.mockResolvedValue(actor);
    db.requireAction.mockResolvedValue(actor);
    db.customer.findMany.mockResolvedValue([row]);
    db.customer.count.mockResolvedValue(2508);
    db.customer.aggregate.mockResolvedValue({ _sum: { remainingDebt: -150 }, _count: { _all: 7 } });
    db.customerLedger.groupBy.mockResolvedValue([{ companyId: "co1", _count: { _all: 12 } }]);
    db.company.findMany.mockResolvedValue([{ id: "co1" }]);
    db.salesOrder.findMany.mockResolvedValue([]);
    db.customerPayment.findMany.mockResolvedValue([]);
    db.returnTransaction.findMany.mockResolvedValue([]);
    db.settlement.findMany.mockResolvedValue([]);
    db.treasuryTransaction.findMany.mockResolvedValue([]);
  });

  it("returns one page with the totals, the card sums and the tab counts", async () => {
    const res = await call("?page=2&pageSize=25");
    const body = (await res.json()) as {
      items: unknown[];
      total: number;
      page: number;
      pageSize: number;
      stats: { totalRemaining: number; debtorsCount: number; creditCount: number; totalCredit: number };
      tabs: { counts: Record<string, number>; all: number };
    };
    expect(res.status).toBe(200);
    expect(body.page).toBe(2);
    expect(body.items).toHaveLength(1);
    expect(body.total).toBe(2508);
    expect(body.stats.totalCredit).toBe(150);
    // A company tab counts the rows registered in that company as well as the
    // rows with a movement for it — counting movements alone put 2,472
    // customers of شركة القطاعي under «بدون شركة» in production.
    expect(body.tabs.counts.co1).toBe(2508);
    expect(body.tabs.all).toBe(2508);
    const args = db.customer.findMany.mock.calls[0][0];
    expect(args.skip).toBe(25);
    expect(args.take).toBe(25);
    // The row carries the company ids for its chips and each company's ledger
    // balance, so the table can show the reader's company figure rather than a
    // total across companies. The rest of the customer detail stays out.
    expect(args.select.ledgers).toEqual({ select: { companyId: true, balance: true } });
    expect(args.select.payments).toBeUndefined();
    expect((body.items[0] as { companyIds?: string[] }).companyIds).toEqual([]);
    expect((body.items[0] as { ledgers?: unknown[] }).ledgers).toEqual([]);
  });

  it("allows bounded larger export pages without dropping company filtering or debt permissions", async () => {
    db.requirePageAccess.mockResolvedValue({
      ...actor,
      permissions: { ...gmPerms, roleKey: "SALES_EMPLOYEE", pages: new Set(["customers"]) },
    });
    db.customer.findMany.mockResolvedValue([{ id: row.id, name: row.name, isActive: true, lastPaymentDate: null, ledgers: [{ companyId: "co1" }] }]);
    const res = await call("?export=1&page=2&pageSize=2500&company=co1");
    const data = await res.json();
    expect(data.pageSize).toBe(1000);
    expect(data.items[0]).not.toHaveProperty("remainingDebt");
    expect(data.items[0]).not.toHaveProperty("statementToken");
    expect(data.items[0].companyIds).toEqual(["co1"]);
    // The balances per company come with the row now; nothing else does.
    expect(data.items[0].ledgers).toEqual([{ companyId: "co1" }]);
    expect(data.items[0].lastPaymentDate).toBeNull();
    const args = db.customer.findMany.mock.calls[0][0];
    expect(args.take).toBe(1000);
    expect(args.skip).toBe(1000);
    expect(args.orderBy).toEqual([{ createdAt: "desc" }, { id: "desc" }]);
    expect(args.select).toMatchObject({ isActive: true, remainingDebt: false, creditLimit: false, totalDebt: false });
    expect(args.select).not.toHaveProperty("statementToken");
    expect(args.select).not.toHaveProperty("notes");
    expect(db.customer.aggregate).not.toHaveBeenCalled();
    expect(db.customerLedger.groupBy).not.toHaveBeenCalled();
    // The tab he picked reaches the export, so the file holds what the table
    // holds. The reader's own company is not what narrows the list (the shared
    // list, client decision 21/12); the tab is.
    expect(JSON.stringify(args.where ?? {})).toContain('"companyId":"co1"');
  });

  it("keeps ordinary and payment-enriched paging capped at 100", async () => {
    const ordinary = await call("?pageSize=1000");
    const enriched = await call("?export=1&pageSize=1000&include=payments");
    expect((await ordinary.json()).pageSize).toBe(100);
    expect((await enriched.json()).pageSize).toBe(100);
  });

  it("keeps the statement token out of the paged rows", async () => {
    const res = await call("?page=1");
    const body = (await res.json()) as { items: Array<Record<string, unknown>> };
    expect("statementToken" in body.items[0]).toBe(false);
  });

  it("applies the company tab where the rows are read and counted", async () => {
    // The tab used to be pinned to "" in the route, so clicking a company changed
    // no row — only the balance cell — while the badge above the table counted
    // that company's customers (audit 2.1). It is a filter he chose, not the
    // reader's company scope, so it reaches the database.
    await call("?page=1&company=co1");
    const args = db.customer.findMany.mock.calls[0][0];
    const where = JSON.stringify(args.where ?? {});
    expect(where).toContain('"companyId":"co1"');
    // Registered in the company, or carrying a movement for it.
    expect(where).toContain('"ledgers":{"some":{"companyId":"co1"}}');
  });

  it("applies the no-company tab the same way", async () => {
    await call("?page=1&company=__no_company__");
    const args = db.customer.findMany.mock.calls[0][0];
    const where = JSON.stringify(args.where ?? {});
    expect(where).toContain('"companyId":null');
    expect(where).toContain('"ledgers":{"none":{}}');
  });

  it("keeps the export on the same filter as the table", async () => {
    await call("?export=1&company=co1&pageSize=1000");
    const args = db.customer.findMany.mock.calls[0][0];
    expect(JSON.stringify(args.where ?? {})).toContain('"companyId":"co1"');
  });

  it("searches name, email and phone", async () => {
    await call("?page=1&q=مؤمن");
    const or = JSON.stringify(db.customer.findMany.mock.calls[0][0].where);
    expect(or).toContain("مؤمن");
    expect(or).toContain("phone");
  });
});
