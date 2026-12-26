import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * المهندس بيشوف طلباته هو بس — والفلتر بقى في الاستعلام.
 *
 * Written before the change, as asked. The first case pins the privacy rule: an
 * engineer's request must reach the database already narrowed to his own
 * engineerId, not be narrowed afterwards in his browser. The rest pin the
 * filters the screen used to apply locally (status, priority, engineer, search)
 * and the scope the screen calls «الشهر / المفتوح / المستعجل / بدون مهندس».
 */
const db = vi.hoisted(() => ({
  serviceRequest: { findMany: vi.fn(), count: vi.fn() },
  engineer: { findFirst: vi.fn() },
  user: { findUnique: vi.fn() },
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { serviceRequest: db.serviceRequest, engineer: db.engineer, user: db.user },
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requirePageAccess,
  requireAnyAction: db.requirePageAccess,
}));
vi.mock("@/lib/engineer-scope", async () => {
  const actual = await vi.importActual<typeof import("@/lib/engineer-scope")>("@/lib/engineer-scope");
  return {
    ...actual,
    engineerRequestScope: async (actorArg: { role?: string }) =>
      actorArg?.role === "ENGINEER" ? { engineerId: "eng-1" } : undefined,
  };
});

import { GET } from "@/app/api/service-requests/route";

let actor: { id: string; role: string; companyId: string | null };

const call = (query: string) => GET(new Request(`http://localhost/api/service-requests${query}`));

describe("service requests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actor = { id: "u-eng", role: "ENGINEER", companyId: null };
    db.requirePageAccess.mockImplementation(async () => actor);
    db.serviceRequest.findMany.mockResolvedValue([]);
    db.serviceRequest.count.mockResolvedValue(0);
  });

  it("narrows an engineer's request to his own rows in the query, not in his browser", async () => {
    const res = await call("?page=1&pageSize=25");
    expect(res.status).toBe(200);
    const where = JSON.stringify((db.serviceRequest.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain('"engineerId":"eng-1"');
  });

  it("filters by status, priority and search in the query", async () => {
    actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    await call("?page=1&pageSize=25&status=NEW&priority=URGENT&q=تكييف");
    const where = JSON.stringify((db.serviceRequest.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain('"status":"NEW"');
    expect(where).toContain('"priority":"URGENT"');
    expect(where).toContain("تكييف");
  });

  it("adds no clause for «الكل»", async () => {
    actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    await call("?page=1&pageSize=25");
    const where = JSON.stringify((db.serviceRequest.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).not.toContain('"status"');
    expect(where).not.toContain('"priority"');
  });

  it("keeps the scope: «بدون مهندس» asks the database for rows with no engineer", async () => {
    actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    await call("?page=1&pageSize=25&scope=unassigned");
    const where = JSON.stringify((db.serviceRequest.findMany.mock.calls[0][0] as { where?: unknown }).where ?? {});
    expect(where).toContain('"engineerId":null');
  });

  it("pages in the database and answers the cards' numbers over the filtered set", async () => {
    actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    db.serviceRequest.count.mockResolvedValue(120);
    const res = await call("?page=2&pageSize=25");
    const body = (await res.json()) as { total: number; page: number; stats: { total: number } };
    const args = db.serviceRequest.findMany.mock.calls[0][0] as { skip: number; take: number };
    expect(args.skip).toBe(25);
    expect(args.take).toBe(25);
    expect(body.total).toBe(120);
    expect(body.page).toBe(2);
    expect(body.stats.total).toBe(120);
  });

  it("answers the export with every matching row, not a page of 25", async () => {
    actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };
    db.serviceRequest.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    const res = await call("?status=NEW&q=تكييف");
    const body = (await res.json()) as unknown;
    expect(Array.isArray(body)).toBe(true);
    expect((body as unknown[]).length).toBe(2);
    const args = db.serviceRequest.findMany.mock.calls[0][0] as { skip?: number; take?: number };
    expect(args.skip).toBeUndefined();
    expect(args.take).toBeUndefined();
  });
});
