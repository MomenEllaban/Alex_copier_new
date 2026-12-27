import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * عكس الدفعة: كل سطورها، بسبب واحد، والمرجع مع كل سطر في السجل.
 *
 * A batch is one save. Reversing it must put every line back the way the single
 * expense screen does — and it must refuse without a written reason, because the
 * reason is what the approvals log keeps.
 */
const mocks = vi.hoisted(() => ({
  prisma: { expense: { findMany: vi.fn() } },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  auditTransaction: vi.fn(),
  claimAudit: vi.fn(),
  deleteExpenseInTx: vi.fn(),
  canActOnCompany: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  claimAudit: mocks.claimAudit,
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/company-scope", () => ({
  canActOnCompany: mocks.canActOnCompany,
  canViewCompanyReport: vi.fn(() => true),
}));
vi.mock("@/lib/expenses/delete-expense", () => ({ deleteExpenseInTx: mocks.deleteExpenseInTx }));

import { POST } from "@/app/api/expenses/batch/[batchId]/reverse/route";

const rows = [
  {
    id: "exp-1",
    companyId: "c1",
    description: "إيجار ديسمبر",
    category: "إيجار",
    amount: 2500,
    date: new Date("2026-12-27T09:00:00Z"),
    treasuryId: "t1",
    treasuryTransaction: { id: "tt-1", status: "POSTED", isDeleted: false, reversedTransactionId: null },
  },
  {
    id: "exp-2",
    companyId: "c1",
    description: "فاتورة كهرباء",
    category: "كهرباء",
    amount: 350.5,
    date: new Date("2026-12-27T09:00:00Z"),
    treasuryId: "t1",
    treasuryTransaction: { id: "tt-2", status: "POSTED", isDeleted: false, reversedTransactionId: null },
  },
];

const call = (body: unknown) =>
  POST(
    new Request("http://localhost/api/expenses/batch/batch-1/reverse", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ batchId: "batch-1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
  mocks.requireAuth.mockResolvedValue(null);
  mocks.canActOnCompany.mockReturnValue(true);
  mocks.prisma.expense.findMany.mockResolvedValue(rows);
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn({}));
  mocks.deleteExpenseInTx.mockResolvedValue("REVERSED");
});

describe("a batch is reversed as one operation", () => {
  it("puts every line back with the same reason and the batch reference", async () => {
    const res = await call({ reason: "الدفعة اتسجلت بالغلط" });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.reversed).toBe(2);
    expect(data.vouchersReversed).toBe(2);
    expect(data.batchId).toBe("batch-1");

    expect(mocks.deleteExpenseInTx).toHaveBeenCalledTimes(2);
    const first = mocks.deleteExpenseInTx.mock.calls[0][1];
    expect(first.reason).toBe("الدفعة اتسجلت بالغلط");
    expect(first.batchId).toBe("batch-1");
    expect(first.expense.id).toBe("exp-1");
    expect(first.expense.treasuryTransaction.id).toBe("tt-1");
  });

  it("refuses without a written reason and touches nothing", async () => {
    const res = await call({});
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("DELETE_REASON_REQUIRED");
    expect(mocks.deleteExpenseInTx).not.toHaveBeenCalled();
  });

  it("refuses a batch that belongs to another company", async () => {
    mocks.canActOnCompany.mockReturnValue(false);
    const res = await call({ reason: "سبب" });
    expect(res.status).toBe(403);
    expect(mocks.deleteExpenseInTx).not.toHaveBeenCalled();
  });

  it("says so when the batch does not exist", async () => {
    mocks.prisma.expense.findMany.mockResolvedValue([]);
    const res = await call({ reason: "سبب" });
    expect(res.status).toBe(404);
  });
});
