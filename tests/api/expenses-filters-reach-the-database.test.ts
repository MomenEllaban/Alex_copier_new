import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * مصاريف: الفلتر والصفحة والتصدير من نفس الاستعلام.
 *
 * The company, the category and the search ran in the browser over whatever
 * page had been loaded, and paging was a slice of that array — so the table, the
 * count, the cards and the export each described a different set of rows (audit
 * 2.2). They all reach the database now, and «الكل» is an empty filter.
 */
const db = vi.hoisted(() => ({
  expense: { findMany: vi.fn(), count: vi.fn(), aggregate: vi.fn() },
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: db.expense ? { expense: db.expense } : {} }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requirePageAccess,
  requireAnyAction: db.requirePageAccess,
}));

import { GET } from "@/app/api/expenses/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const call = (query: string) => GET(new Request(`http://localhost/api/expenses${query}`));

describe("the expenses list reads its filters from the query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.requirePageAccess.mockResolvedValue(actor);
    db.expense.findMany.mockResolvedValue([]);
    db.expense.count.mockResolvedValue(0);
    db.expense.aggregate.mockResolvedValue({ _sum: { amount: 0 } });
  });

  it("adds no clause for «الكل»", async () => {
    const res = await call("?page=1&pageSize=25");
    expect(res.status).toBe(200);
    const where = JSON.stringify((db.expense.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).not.toContain("expenseCategoryId");
    expect(where).not.toContain("filterCompanyId");
  });

  it("filters by company and category in the database", async () => {
    await call("?page=1&pageSize=25&filterCompanyId=co1&categoryId=cat1");
    const where = JSON.stringify((db.expense.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain('"companyId":"co1"');
    expect(where).toContain('"expenseCategoryId":"cat1"');
  });

  it("searches the description, the category and the company", async () => {
    await call("?page=1&pageSize=25&q=كهرباء");
    const where = JSON.stringify((db.expense.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain("كهرباء");
    expect(where).toContain("description");
  });

  it("pages in the database and answers the totals of the whole set", async () => {
    db.expense.count.mockResolvedValue(400);
    db.expense.aggregate.mockResolvedValue({ _sum: { amount: 12_345 } });
    const res = await call("?page=3&pageSize=25&filterCompanyId=co1");
    const body = (await res.json()) as { total: number; page: number; sum: number };
    const args = db.expense.findMany.mock.calls[0][0] as { skip: number; take: number };
    expect(args.skip).toBe(50);
    expect(args.take).toBe(25);
    expect(body.total).toBe(400);
    expect(body.page).toBe(3);
    expect(body.sum).toBe(12_345);
    // The count is over the filtered set, not the page.
    expect(JSON.stringify((db.expense.count.mock.calls[0][0] as { where?: unknown }).where)).toContain('"companyId":"co1"');
  });

  it("still answers an array for a caller that does not ask for a page", async () => {
    const res = await call("?from=2026-12-01&to=2026-12-26");
    const body = await res.json();
    expect(Array.isArray(body)).toBe(true);
    expect(db.expense.count).not.toHaveBeenCalled();
  });
});
