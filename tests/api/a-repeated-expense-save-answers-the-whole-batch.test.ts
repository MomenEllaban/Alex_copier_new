import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * إعادة الحفظ بترجع الدفعة كلها، مش أول سطر.
 *
 * The first row is the only one carrying `clientRequestId` (it is unique per
 * company), so a repeated submit looked the batch up by that id alone and
 * answered with one expense and one expense's total while the save had written
 * several. The batch id is on every row, so the answer is the whole operation.
 */
const mocks = vi.hoisted(() => ({
  prisma: {
    expense: { create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
    investor: { findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    expenseCategory: { findMany: vi.fn() },
    $transaction: vi.fn(),
  },
  post: vi.fn(),
  requirePageAccess: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/treasury", () => ({
  TreasuryError: class TreasuryError extends Error { status = 400; code = "X"; },
  validateTreasuryForCompany: async (_tx: unknown, id: string | null) => id,
  ensureDefaultTreasury: async () => ({ id: "tr_default" }),
  postTreasuryTransaction: mocks.post,
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
  requireRole: vi.fn(),
}));
vi.mock("@/lib/prisma-errors", () => ({ traceError: () => 500 }));

import { POST } from "@/app/api/expenses/batch/route";

const row = (id: string, amount: number) => ({
  id,
  amount,
  batchId: "batch-1",
  description: `line ${id}`,
  category: "بند",
  company: {},
  expenseCategory: null,
  payer: null,
  treasury: null,
});

function batchRequest(body: object) {
  return new Request("http://localhost/api/expenses/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: "cmp_1" });
  mocks.requireAuth.mockResolvedValue(null);
  mocks.prisma.company.findUnique.mockResolvedValue({ id: "cmp_1" });
  mocks.prisma.expenseCategory.findMany.mockResolvedValue([]);
  mocks.prisma.$transaction.mockImplementation(async (fn: (tx: typeof mocks.prisma) => unknown) => fn(mocks.prisma));
  mocks.prisma.expense.create.mockImplementation(async (args: { data: { amount: number } }) =>
    row(`exp-${mocks.prisma.expense.create.mock.calls.length}`, args.data.amount),
  );
});

describe("a repeated expense save answers the whole batch", () => {
  it("returns every line and the batch total, not the first row", async () => {
    // The save already happened: line 0 carries the request id, both carry the batch.
    mocks.prisma.expense.findFirst.mockResolvedValue({ batchId: "batch-1" });
    mocks.prisma.expense.findMany.mockResolvedValue([row("exp-1", 2500), row("exp-2", 350.5)]);

    const res = await POST(
      batchRequest({
        companyId: "cmp_1",
        clientRequestId: "req-1",
        items: [
          { categoryId: "cat_1", category: "ايجار", description: "ايجار الشهر", amount: 2500 },
          { categoryId: null, category: "كهرباء", description: "فاتورة كهرباء", amount: 350.5 },
        ],
      }),
    );

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.duplicateRequest).toBe(true);
    expect(data.count).toBe(2);
    expect(data.total).toBe(2850.5);
    expect(data.batchId).toBe("batch-1");
    // It looked the batch up, not just the row that carries the request id.
    expect(mocks.prisma.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { companyId: "cmp_1", batchId: "batch-1" } }),
    );
    // And it did not pay the money out a second time.
    expect(mocks.prisma.expense.create).not.toHaveBeenCalled();
  });

  it("stamps one batch id on every row it writes", async () => {
    mocks.prisma.expense.findFirst.mockResolvedValue(null);

    const res = await POST(
      batchRequest({
        companyId: "cmp_1",
        clientRequestId: "req-2",
        items: [
          { categoryId: null, category: "ايجار", description: "ايجار الشهر", amount: 100 },
          { categoryId: null, category: "كهرباء", description: "فاتورة كهرباء", amount: 200 },
        ],
      }),
    );

    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.batchId).toBeTruthy();
    const written = mocks.prisma.expense.create.mock.calls.map((call) => (call[0] as { data: { batchId?: string } }).data.batchId);
    expect(written).toHaveLength(2);
    expect(new Set(written).size).toBe(1);
    expect(written[0]).toBe(data.batchId);
  });
});
