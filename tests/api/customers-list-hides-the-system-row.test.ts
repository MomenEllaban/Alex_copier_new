import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * عميل السيستم مش عميل في الليستة.
 *
 * The cash-sale card (CASH-000) carries no company and no balance, so the list
 * showed it as a phantom row reading 0 ج.م and its tab counters counted it. It
 * stays in the database — a cash sale still posts to it, and the pickers still
 * offer it — and the list and its counters leave it out.
 */
const mocks = vi.hoisted(() => ({
  customer: {
    count: vi.fn(async () => 0),
    findMany: vi.fn(async () => []),
    aggregate: vi.fn(async () => ({ _sum: { remainingDebt: 0 } })),
  },
  company: { findMany: vi.fn(async () => []) },
  customerLedger: {
    findMany: vi.fn(async () => []),
    count: vi.fn(async () => 0),
    aggregate: vi.fn(async () => ({ _sum: { balance: 0 } })),
    groupBy: vi.fn(async () => []),
  },
  // The row's balance is read through the one reader, which reads his documents.
  salesOrder: { findMany: vi.fn(async () => []) },
  customerPayment: { findMany: vi.fn(async () => []) },
  returnTransaction: { findMany: vi.fn(async () => []) },
  settlement: { findMany: vi.fn(async () => []) },
  treasuryTransaction: { findMany: vi.fn(async () => []) },
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks }));
vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.requirePageAccess,
  requireAuth: async () => ({ id: "u1", role: "GENERAL_MANAGER" }),
  requireAction: mocks.requirePageAccess,
  requireAnyAction: mocks.requirePageAccess,
}));

import { GET } from "@/app/api/customers/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null, permissions: { customers: { view: true, viewDebts: true } } };

/** Every `where` the route handed to the customer table. */
function wheresSeen(): unknown[] {
  return [...mocks.customer.count.mock.calls, ...mocks.customer.findMany.mock.calls].map(
    (call) => (call[0] as { where?: unknown })?.where,
  );
}

const excludesSystemRow = (where: unknown) => JSON.stringify(where ?? {}).includes('"CASH-000"');

describe("the customer list leaves the system row out", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(actor);
  });

  // The paged path — rows, total, tab counters, money aggregates and export — is
  // proved against the database in
  // tests/api/customers-list-keeps-null-code.test.ts: an ordinary customer with a
  // null code has to appear in the list, be counted, and the list has to be
  // non-empty. A mocked `where` cannot catch the null-code bug, which is why the
  // proof lives there and not here.

  it("the plain list leaves it out too", async () => {
    await GET(new Request("http://localhost/api/customers?archived=0"));
    const wheres = wheresSeen();
    expect(wheres.length).toBeGreaterThan(0);
    for (const where of wheres) {
      expect(excludesSystemRow(where), JSON.stringify(where)).toBe(true);
    }
  });

  it("the pickers still see it, so a cash sale can still find it", async () => {
    mocks.customer.findMany.mockResolvedValueOnce([{ id: "cash-system-customer", name: "عميل سيستم نقدي", code: "CASH-000", ledgers: [] }]);
    const res = await GET(new Request("http://localhost/api/customers?fields=id,name&archived=0"));
    const body = (await res.json()) as { code?: string }[];
    expect(body.some((row) => row.code === "CASH-000")).toBe(true);
    const lightWhere = (mocks.customer.findMany.mock.calls[0]?.[0] as { where?: unknown })?.where;
    expect(excludesSystemRow(lightWhere)).toBe(false);
  });
});
