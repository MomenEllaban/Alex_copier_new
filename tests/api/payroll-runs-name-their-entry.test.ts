import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    payrollRun: { findMany: vi.fn() },
    treasuryTransaction: { findMany: vi.fn(async () => []) },
    journalEntry: { findMany: vi.fn(async () => []) },
    company: { findMany: vi.fn(async () => []) },
  };
  return { db, requirePageAccess: vi.fn(), requireAuth: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { GET } from "@/app/api/hr/payroll/route";

describe("payroll runs carry the entry number the reversal dialog names (T10)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER" });
    mocks.db.payrollRun.findMany.mockResolvedValue([
      {
        id: "run1",
        companyId: "co1",
        status: "LOCKED",
        journalEntryId: "je1",
        Period: { month: 12, year: 2026 },
        Company: null,
        _count: { Items: 0 },
      },
    ]);
    mocks.db.journalEntry.findMany.mockResolvedValue([{ id: "je1", entryNumber: "JE-2026-ABC123" }]);
  });

  it("returns the entry number for the run that has one", async () => {
    const response = await GET(new Request("http://localhost/api/hr/payroll"));
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body[0].journalEntryNumber).toBe("JE-2026-ABC123");
    expect(mocks.db.journalEntry.findMany).toHaveBeenCalledWith({
      where: { id: { in: ["je1"] } },
      select: { id: true, entryNumber: true },
    });
  });

  it("says nothing rather than guessing when the run has no entry", async () => {
    mocks.db.payrollRun.findMany.mockResolvedValue([
      { id: "run2", companyId: "co1", status: "DRAFT", journalEntryId: null, Period: { month: 12, year: 2026 }, Company: null, _count: { Items: 0 } },
    ]);

    const response = await GET(new Request("http://localhost/api/hr/payroll"));
    const body = await response.json();

    expect(body[0].journalEntryNumber).toBeNull();
  });
});
