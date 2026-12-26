import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: { journalEntry: { findMany: vi.fn(), count: vi.fn() }, journalEntryItem: { findMany: vi.fn() } },
  requirePageAccess: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyPage: (page: string) => mocks.requirePageAccess(page),
}));

import { GET } from "@/app/api/accounting/journal/route";

describe("the journal refuses a reversed date range with a sentence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: null });
  });

  it("answers 400 REVERSED_DATE_RANGE instead of an empty page", async () => {
    const response = await GET(new Request("http://localhost/api/accounting/journal?companyId=co1&from=2026-12-31&to=2026-12-01"));
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("REVERSED_DATE_RANGE");
    expect(body.error).toContain("المدى مقلوب");
    expect(mocks.prisma.journalEntry.findMany).not.toHaveBeenCalled();
  });
});
