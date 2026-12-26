import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    workshopDailyBook: { findFirst: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  db.$transaction = vi.fn(async (fn: any) => fn(db));
  return { db, requireRole: vi.fn(), requireAuth: vi.fn(), getWorkshopCompany: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireRole: mocks.requireRole,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/workshop-daily", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@/lib/workshop-daily");
  return { ...actual, getWorkshopCompany: mocks.getWorkshopCompany };
});

import { POST } from "@/app/api/workshop-daily/books/[id]/reopen/route";

const REASON = "حركة اتسجلت بالغلط ولازم تتعكس";

const call = (body?: object) =>
  POST(
    new Request("http://localhost/api/workshop-daily/books/b1/reopen", {
      method: "POST",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    }),
    { params: Promise.resolve({ id: "b1" }) } as never,
  );

describe("reopening a closed workshop day (T4)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRole.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
    mocks.getWorkshopCompany.mockResolvedValue({ id: "co-qatai" });
    mocks.db.workshopDailyBook.findFirst.mockResolvedValue({ id: "b1", status: "CLOSED", bookDate: new Date(), closedBy: "u9", closedAt: new Date(), handoverAmount: 500 });
  });

  it("refuses without a reason and leaves the day closed", async () => {
    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("REASON_REQUIRED");
    expect(mocks.db.workshopDailyBook.update).not.toHaveBeenCalled();
  });

  it("reopens the day and records who did it and why", async () => {
    const response = await call({ reason: REASON });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(mocks.db.workshopDailyBook.update).toHaveBeenCalledWith({
      where: { id: "b1" },
      data: { status: "OPEN", closedBy: null, closedAt: null },
    });
    expect(mocks.db.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entity: "WorkshopDailyBook",
          action: "UPDATE",
          after: expect.objectContaining({ status: "OPEN", reason: REASON }),
        }),
      }),
    );
  });

  it("says the day is already open instead of pretending to reopen it", async () => {
    mocks.db.workshopDailyBook.findFirst.mockResolvedValue({ id: "b1", status: "OPEN", bookDate: new Date(), closedBy: null, closedAt: null, handoverAmount: null });

    const response = await call({ reason: "محاولة فتح يوم مفتوح" });

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("BOOK_ALREADY_OPEN");
  });
});
