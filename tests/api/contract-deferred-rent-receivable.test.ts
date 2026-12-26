import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * عقد الإيجار الآجل بيسجّل مستحقاته من أول يوم (T15 decision 2).
 *
 * A deferred rent contract used to leave the customer owing a year of rent while
 * both his balance and the revenue account read zero. These tests hold the two
 * halves of the fix: the value is recognised on the contract's first day and
 * split over its cycles, and a cash contract keeps recognising on collection —
 * nothing changes for the contracts that already work.
 */

const { post, tx, db } = vi.hoisted(() => {
  const tx = {
    contract: {
      create: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(async () => ({ contractNumber: "CTR-2026-0001" })),
    },
    account: { findFirst: vi.fn() },
    accountingRoleMap: { findUnique: vi.fn(async () => null) },
    journalEntry: { create: vi.fn(async () => ({ id: "je-1" })), count: vi.fn(async () => 0), findMany: vi.fn(async () => []) },
    journalEntryItem: { aggregate: vi.fn() },
    contractInstallment: { createMany: vi.fn(async () => ({ count: 0 })), deleteMany: vi.fn(async () => ({ count: 0 })), count: vi.fn(async () => 0) },
    treasuryTransaction: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
  };
  return {
    post: vi.fn(),
    tx,
    db: {
      customer: { findUnique: vi.fn(async () => ({ id: "c1" })) },
      machine: { count: vi.fn() },
      contract: { findUnique: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)),
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(async () => ({ id: "u1", role: "ACCOUNTANT", companyId: "co1" })),
  requirePageAccess: vi.fn(async () => ({ id: "u1", role: "ACCOUNTANT", companyId: "co1" })),
  requireAction: vi.fn(async () => ({ id: "u1", role: "ACCOUNTANT", companyId: "co1" })),
}));
vi.mock("@/lib/treasury", async () => {
  class TreasuryError extends Error {
    code: string;
    status: number;
    constructor(m: string, c: string, s = 400) { super(m); this.code = c; this.status = s; }
  }
  return { postTreasuryTransaction: post, reverseTreasuryTransaction: vi.fn(), TreasuryError };
});

import { POST } from "@/app/api/contracts/route";

const rentContract = (paymentMethod: "CASH" | "CREDIT") =>
  new Request("http://x/api/contracts", {
    method: "POST",
    body: JSON.stringify({
      customerId: "c1",
      companyId: "co1",
      contractType: "RENTAL",
      billingCycle: "MONTHLY",
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      value: 12000,
      amountPaid: 0,
      paymentMethod,
    }),
  });

describe("a deferred rent contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // 1100 is the customer receivable, 4001 the revenue the rent lands on.
    tx.account.findFirst.mockImplementation(async ({ where }: { where: { code?: string } }) => ({ id: where.code === "1100" ? "acc-1100" : "acc-4001" }));
    tx.journalEntry.count.mockResolvedValue(0);
  });

  it("is recognised on the customer on the day it starts, and split over its cycles", async () => {
    tx.contract.create.mockResolvedValue({
      id: "ct1",
      contractNumber: "CTR-2026-0001",
      companyId: "co1",
      contractType: "RENTAL",
      paymentMethod: "CREDIT",
      billingCycle: "MONTHLY",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-12-31T00:00:00.000Z"),
      value: 12000,
      amountPaid: 0,
    });

    const res = await POST(rentContract("CREDIT"));
    expect(res.status).toBe(201);

    const entry = tx.journalEntry.create.mock.calls[0][0].data;
    expect(entry.referenceType).toBe("ContractReceivable");
    expect(entry.date.toISOString().slice(0, 10)).toBe("2026-01-01");
    const lines = entry.items.create as Array<{ accountId: string; debit: number; credit: number }>;
    expect(lines).toEqual([
      { accountId: "acc-1100", debit: 12000, credit: 0 },
      { accountId: "acc-4001", debit: 0, credit: 12000 },
    ]);

    const rows = tx.contractInstallment.createMany.mock.calls[0][0].data as Array<{ sequence: number; amount: number; dueDate: Date }>;
    expect(rows).toHaveLength(12);
    expect(rows[0].dueDate.toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(Math.round(rows.reduce((sum, row) => sum + row.amount, 0) * 100) / 100).toBe(12000);
  });

  it("a cash rent contract recognises nothing and keeps its schedule empty", async () => {
    tx.contract.create.mockResolvedValue({
      id: "ct2",
      contractNumber: "CTR-2026-0002",
      companyId: "co1",
      contractType: "RENTAL",
      paymentMethod: "CASH",
      billingCycle: "MONTHLY",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-12-31T00:00:00.000Z"),
      value: 12000,
      amountPaid: 0,
    });

    const res = await POST(rentContract("CASH"));
    expect(res.status).toBe(201);
    expect(tx.journalEntry.create).not.toHaveBeenCalled();
    expect(tx.contractInstallment.createMany).not.toHaveBeenCalled();
  });

  it("a maintenance contract is untouched, whatever its payment type", async () => {
    tx.contract.create.mockResolvedValue({
      id: "ct3",
      contractNumber: "CTR-2026-0003",
      companyId: "co1",
      contractType: "MAINTENANCE_ONLY",
      paymentMethod: "CREDIT",
      billingCycle: "MONTHLY",
      startDate: new Date("2026-01-01T00:00:00.000Z"),
      endDate: new Date("2026-12-31T00:00:00.000Z"),
      value: 12000,
      amountPaid: 0,
    });

    const res = await POST(rentContract("CREDIT"));
    expect(res.status).toBe(201);
    expect(tx.journalEntry.create).not.toHaveBeenCalled();
    expect(tx.contractInstallment.createMany).not.toHaveBeenCalled();
  });
});
