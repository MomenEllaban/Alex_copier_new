import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * اليومية بتفتح على «كل الشركات».
 *
 * The journal is a list of documents, and a document knows which company it
 * belongs to, so the list can read across the group without mixing any books.
 * The trial balance and the ledger cannot: they are per company by nature.
 *
 * Two things this locks down:
 *   1. «all» really reads every company for a group-level reader, including a
 *      general manager who has a home company of his own.
 *   2. «all» never widens a reader who is tied to one company — he still sees
 *      his own company only, and a reader with no company at all is refused
 *      instead of being handed the group.
 */

type Actor = { id: string; role?: string | null; companyId?: string | null };
const auth: { actor: Actor | null } = { actor: null };

vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => (auth.actor ? { id: auth.actor.id } : null),
  requirePageAccess: async () => auth.actor,
}));

const seen: { where: any[]; raw: string[] } = { where: [], raw: [] };

const prismaMock = {
  journalEntry: {
    count: async ({ where }: any) => {
      seen.where.push(where);
      return 0;
    },
    findMany: async () => [],
    findFirst: async ({ where }: any) => {
      seen.where.push(where);
      return null;
    },
  },
  journalEntryItem: {
    aggregate: async () => ({ _sum: { debit: 0, credit: 0 } }),
  },
  approvalLog: { findFirst: async () => null },
  $queryRaw: async (strings: TemplateStringsArray) => {
    seen.raw.push(strings.join("?"));
    return [];
  },
};

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

const { GET } = await import("@/app/api/accounting/journal/route");

const get = (query: string) => GET(new Request(`http://localhost/api/accounting/journal${query}`));

beforeEach(() => {
  seen.where = [];
  seen.raw = [];
  auth.actor = null;
});

describe("the journal reads across the group on «كل الشركات»", () => {
  it("a general manager sees every company, home company or not", async () => {
    auth.actor = { id: "u1", role: "GENERAL_MANAGER", companyId: "c-home" };
    const res = await get("?companyId=all");
    expect(res.status).toBe(200);
    // The list query carries no company filter, and the grouped totals neither.
    expect(seen.where[0]?.companyId).toBeUndefined();
    await get("?companyId=all&group=month");
    expect(seen.raw.at(-1)).not.toContain('"companyId" =');
  });

  it("an accountant works across the group too", async () => {
    auth.actor = { id: "u2", role: "ACCOUNTANT", companyId: null };
    const res = await get("?companyId=all");
    expect(res.status).toBe(200);
    expect(seen.where[0]?.companyId).toBeUndefined();
  });

  it("a reader tied to one company stays in his company even when the screen says «all»", async () => {
    auth.actor = { id: "u3", role: "COMPANY_MANAGER", companyId: "c1" };
    const res = await get("?companyId=all");
    expect(res.status).toBe(200);
    expect(seen.where[0]?.companyId).toBe("c1");
  });

  it("a reader with a role and no company is refused, not handed the group", async () => {
    auth.actor = { id: "u4", role: "SALES_EMPLOYEE", companyId: null };
    const res = await get("?companyId=all");
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COMPANY_REQUIRED");
    expect(seen.where).toHaveLength(0);
  });

  it("one entry still needs its company, because an entry lives inside one", async () => {
    auth.actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    const res = await get("?companyId=all&entryId=je-1");
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("COMPANY_REQUIRED");
  });
});
