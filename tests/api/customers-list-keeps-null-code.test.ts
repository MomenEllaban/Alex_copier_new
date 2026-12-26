import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { isLocalDatabaseUrl } from "../../prisma/destructive-guard";

/**
 * عميل بكود فاضي لازم يظهر في الليستة.
 *
 * `Customer.code` is nullable and nothing sets it on an ordinary customer, so the
 * exclusion for the system-owned cash row has to be written for SQL. The shape
 * `NOT (code = 'CASH-000' OR id = 'cash-system-customer')` is `NOT (NULL OR
 * FALSE)` = NULL for every real customer, and Prisma's `not` does not return NULL
 * rows — the list, its total, the tab counters, the money aggregates and the
 * export all came back empty.
 *
 * This test runs against the database the suite is pointed at: it creates an
 * ordinary customer with no code, asks the list for it, and takes it away again.
 */
const mocks = vi.hoisted(() => ({ requirePageAccess: vi.fn(), requireAction: vi.fn() }));

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
  requireAnyAction: mocks.requireAction,
}));

import { prisma } from "@/lib/prisma";
import { GET } from "@/app/api/customers/route";

const actor = {
  id: "u-null-code",
  role: "GENERAL_MANAGER",
  companyId: null,
  permissions: {
    roleId: "role-gm",
    roleKey: "GENERAL_MANAGER",
    isSystem: true,
    pages: new Set(["customers"]),
    actions: new Set(["customers:view"]),
    fromDatabase: true,
  },
};

const name = `عميل بلا كود ${Date.now()}`;
let createdId = "";

// This is the only test in the repo that writes to a database, so it runs only
// against a local one: `npm test` loads no .env, and an exported DATABASE_URL
// could be anything — including a real one. Everywhere else it skips.
const databaseIsLocal = isLocalDatabaseUrl(process.env.DATABASE_URL);

describe.skipIf(!databaseIsLocal)("the customer list keeps a customer whose code is null", () => {
  beforeAll(async () => {
    mocks.requirePageAccess.mockResolvedValue(actor);
    mocks.requireAction.mockResolvedValue(actor);
    const created = await prisma.customer.create({
      data: { name, code: null, isActive: true },
      select: { id: true },
    });
    createdId = created.id;
  });

  afterAll(async () => {
    // The row this test made. In a finally so a crashed test cannot leave a
    // customer behind in whatever database it ran against.
    try {
      if (createdId) await prisma.customer.delete({ where: { id: createdId } });
    } finally {
      createdId = "";
    }
  });

  it("appears in the paged list", async () => {
    const res = await GET(new Request(`http://localhost/api/customers?page=1&pageSize=50&q=${encodeURIComponent(name)}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string }[]; total: number };
    expect(body.items.map((row) => row.id)).toContain(createdId);
    expect(body.total).toBe(1);
  });

  it("is counted, so the total is not empty above a table that has rows", async () => {
    const res = await GET(new Request("http://localhost/api/customers?page=1&pageSize=25"));
    const body = (await res.json()) as { total: number; items: unknown[] };
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.length).toBeGreaterThan(0);
  });

  it("is found by the plain list the balances screen uses", async () => {
    // Not `fields=id,name` — that is the light picker, a different shape. The
    // balances screen calls the plain list with the money it needs.
    // No `q`: a non-empty search forces the paged shape (an object with items and
    // total), and the plain path answers an array. The balances screen calls it
    // this way and finds the customer in the array.
    const res = await GET(new Request("http://localhost/api/customers?include=payments,companyBalances"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: string }[];
    expect(Array.isArray(body)).toBe(true);
    expect(body.map((row) => row.id)).toContain(createdId);
  });

  it("still hides the row the system owns", async () => {
    const res = await GET(new Request("http://localhost/api/customers?page=1&pageSize=100"));
    const body = (await res.json()) as { items: { id: string; code?: string | null }[] };
    expect(body.items.some((row) => row.id === "cash-system-customer")).toBe(false);
    expect(body.items.some((row) => row.code === "CASH-000")).toBe(false);
  });
});
