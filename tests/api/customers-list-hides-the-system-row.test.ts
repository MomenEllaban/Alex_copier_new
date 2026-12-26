import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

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
  },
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

  it("the paged list and its counters read the same base scope", () => {
    // The exclusion sits in scopeClauses, which is the base of listWhere — the
    // rows, the total, the tab counters and the export all read it. The dynamic
    // proof for that base is the plain list below; this one proves the wiring.
    const source = fs.readFileSync(path.join(process.cwd(), "src/app/api/customers/route.ts"), "utf8");
    const paged = source.slice(source.indexOf("const scopeClauses: Record<string, unknown>[] = [];"), source.indexOf("const requestedPage"));
    expect(paged).toContain("scopeClauses.push(NOT_SYSTEM_CUSTOMER);");
    // It names the system row by its code AND its fixed id, never by "code is
    // CASH-000" alone: a real customer can only carry that code by taking it
    // from the system row, and then it is the system row.
    expect(source).toContain('const NOT_SYSTEM_CUSTOMER = { NOT: { OR: [{ code: "CASH-000" }, { id: "cash-system-customer" }] } };');
    // The paged path builds listWhere from the same clauses.
    expect(paged).toContain("const listWhere = clauses.length > 0 ? { AND: clauses } : {};");
  });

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
