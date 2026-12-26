import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الأصناف: الفلتر والصفحة والكروت من نفس الاستعلام.
 *
 * The page loaded the whole catalogue and filtered, counted and sliced it in the
 * browser (audit 2.3). Three rules decide what each number counts:
 *  - the cards count the filtered set, so they add up to the rows under them;
 *  - the archived chip counts this company's archived rows whatever the text
 *    filter says, because its job is to tell you there is something to go back to;
 *  - the duplicate-name check sees the whole catalogue, filtered or not.
 */
const db = vi.hoisted(() => ({
  product: { findMany: vi.fn(), count: vi.fn() },
  warehouseInventory: { groupBy: vi.fn() },
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { product: db.product, warehouseInventory: db.warehouseInventory },
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requirePageAccess,
  requireAnyAction: db.requirePageAccess,
}));

import { GET } from "@/app/api/products/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
const call = (query: string) => GET(new Request(`http://localhost/api/products${query}`));

describe("the products list reads its filters from the query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.requirePageAccess.mockResolvedValue(actor);
    db.product.findMany.mockResolvedValue([]);
    db.product.count.mockResolvedValue(0);
    db.warehouseInventory.groupBy.mockResolvedValue([]);
  });

  it("pages in the database", async () => {
    const res = await call("?page=3&pageSize=25&sort=name&dir=asc");
    expect(res.status).toBe(200);
    const args = db.product.findMany.mock.calls[0][0] as { skip: number; take: number };
    expect(args.skip).toBe(50);
    expect(args.take).toBe(25);
  });

  it("filters by search, type, company and status in the where clause", async () => {
    await call("?page=1&pageSize=25&q=حبر&type=SPARE_PART&filterCompanyId=co1&active=true");
    const where = JSON.stringify((db.product.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain("حبر");
    expect(where).toContain("SPARE_PART");
    expect(where).toContain('"companyId":"co1"');
    expect(where).toContain('"isActive":true');
  });

  it("adds no clause for «الكل»", async () => {
    await call("?page=1&pageSize=25");
    const where = JSON.stringify((db.product.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).not.toContain("SPARE_PART");
    expect(where).not.toContain('"companyId"');
  });

  it("counts the archived chip for the company, whatever the search says", async () => {
    await call("?page=1&pageSize=25&q=حبر&filterCompanyId=co1&active=true");
    const calls = db.product.count.mock.calls.map((callArgs) => JSON.stringify((callArgs[0] as { where?: unknown }).where ?? {}));
    // One of the counts is the archived one: archived rows of this company, with
    // no search and no status in it.
    const archived = calls.find((where) => where.includes('"isActive":false') && where.includes('"companyId":"co1"'));
    expect(archived).toBeTruthy();
    expect(archived).not.toContain("حبر");
  });

  it("sums the stock of the filtered products, not the page", async () => {
    db.product.findMany
      .mockResolvedValueOnce([]) // the page
      .mockResolvedValueOnce([{ id: "p1" }, { id: "p2" }, { id: "p3" }]); // the ids
    db.warehouseInventory.groupBy.mockResolvedValue([
      { productId: "p1", _sum: { quantity: 4 } },
      { productId: "p2", _sum: { quantity: 6 } },
    ]);
    const res = await call("?page=1&pageSize=25");
    const body = (await res.json()) as { stats: { stockQty: number } };
    expect(body.stats.stockQty).toBe(10);
    const groupArgs = db.warehouseInventory.groupBy.mock.calls[0][0] as { where: { productId: { in: string[] } } };
    expect(groupArgs.where.productId.in).toEqual(["p1", "p2", "p3"]);
  });

  it("answers the names on their own for the duplicate check", async () => {
    db.product.findMany.mockResolvedValue([{ id: "p1", name: "حبر", companyId: "co1", isActive: true }]);
    const res = await call("?names=1");
    const body = (await res.json()) as Array<{ id: string }>;
    expect(body[0].id).toBe("p1");
    const args = db.product.findMany.mock.calls[0][0] as { select?: Record<string, boolean> };
    expect(args.select).toEqual({ id: true, name: true, companyId: true, isActive: true });
  });
});
