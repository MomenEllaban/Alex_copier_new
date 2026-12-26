import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    customer: { findMany: vi.fn() },
    engineer: { findUnique: vi.fn() },
  },
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  // 1.7: the customer list is now page-checked; these tests are about scoping.
  requirePageAccess: vi.fn(async () => mocks.requireAuth()),
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: vi.fn(async () => mocks.requireAuth()),
  requireAnyAction: vi.fn(async () => mocks.requireAuth()),
  requireAnyPage: vi.fn(async () => mocks.requireAuth()),
}));

import { GET as listCustomers } from "@/app/api/customers/route";

describe("customers scoping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.customer.findMany.mockResolvedValue([]);
  });

  it("returns all customers for managers", async () => {
    mocks.requireAuth.mockResolvedValue({ id: "gm_1", role: "GENERAL_MANAGER" });
    const res = await listCustomers();
    expect(res.status).toBe(200);
    // The list always carries the system-row exclusion, so the scope lives
    // inside an AND: a manager has no engineer clause of his own.
    const where = mocks.prisma.customer.findMany.mock.calls[0]?.[0]?.where as { AND?: unknown[] } | undefined;
    expect(where?.AND).toBeDefined();
    expect(JSON.stringify(where)).not.toContain("engineerId");
    expect(mocks.prisma.engineer.findUnique).not.toHaveBeenCalled();
  });

  it("filters customers to the engineer's own assignments", async () => {
    mocks.requireAuth.mockResolvedValue({ id: "u_eng", role: "ENGINEER" });
    mocks.prisma.engineer.findUnique.mockResolvedValue({ id: "my_eng" });
    const res = await listCustomers();
    expect(res.status).toBe(200);
    const where = mocks.prisma.customer.findMany.mock.calls[0]?.[0]?.where;
    expect(JSON.stringify(where)).toContain('"engineerId":"my_eng"');
  });

  it("returns nothing when the engineer account is not linked", async () => {
    mocks.requireAuth.mockResolvedValue({ id: "u_orphan", role: "ENGINEER" });
    mocks.prisma.engineer.findUnique.mockResolvedValue(null);
    const res = await listCustomers();
    expect(res.status).toBe(200);
    const where = mocks.prisma.customer.findMany.mock.calls[0]?.[0]?.where;
    expect(JSON.stringify(where)).toContain('"engineerId":"__none__"');
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.requireAuth.mockResolvedValue(null);
    const res = await listCustomers();
    expect(res.status).toBe(401);
  });
});
