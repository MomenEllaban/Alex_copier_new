import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  db: {
    workshopPartMovement: { count: vi.fn(), findMany: vi.fn(), groupBy: vi.fn() },
    approvalLog: { findMany: vi.fn() },
  },
  actor: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requirePageAccess: mocks.actor,
  requireAuth: mocks.actor,
  requireAction: mocks.actor,
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { GET } from "@/app/api/workshop/movements/route";

const manager = { id: "u1", name: "مدير الورشة", role: "WORKSHOP_MANAGER" };

const live = {
  id: "m-live",
  description: "طقم ماكينة",
  deletedAt: null,
  date: new Date("2026-12-31T09:00:00Z"),
};
const cancelled = {
  id: "m-cancelled",
  description: "درام موديل MP3055",
  deletedAt: new Date("2026-12-31T10:00:00Z"),
  date: new Date("2026-12-31T08:00:00Z"),
};

const call = (query = "") =>
  GET(new Request(`http://localhost/api/workshop/movements${query}`));

describe("GET /api/workshop/movements — عرض المحذوفة", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue(manager);
    mocks.db.workshopPartMovement.count.mockResolvedValue(2);
    mocks.db.workshopPartMovement.findMany.mockResolvedValue([live]);
    mocks.db.workshopPartMovement.groupBy.mockResolvedValue([]);
    mocks.db.approvalLog.findMany.mockResolvedValue([]);
  });

  it("hides cancelled movements unless the filter is on", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    const where = mocks.db.workshopPartMovement.findMany.mock.calls[0][0].where;
    expect(where.deletedAt).toBeNull();
    // Nothing is cancelled in the answer, so the audit log is never asked.
    expect(mocks.db.approvalLog.findMany).not.toHaveBeenCalled();
  });

  it("shows cancelled movements and asks for who cancelled them and why", async () => {
    mocks.db.workshopPartMovement.findMany.mockResolvedValue([live, cancelled]);
    mocks.db.approvalLog.findMany.mockResolvedValue([
      {
        entityId: "m-cancelled",
        notes: "اتسجلت مرتين بالغلط",
        createdAt: new Date("2026-12-31T10:00:05Z"),
        user: { id: "u2", name: "مهندس رضا" },
      },
    ]);

    const res = await call("?includeDeleted=true");
    expect(res.status).toBe(200);

    const where = mocks.db.workshopPartMovement.findMany.mock.calls[0][0].where;
    expect("deletedAt" in where).toBe(false);

    const auditWhere = mocks.db.approvalLog.findMany.mock.calls[0][0].where;
    expect(auditWhere.action).toBe("DELETE_WORKSHOP_MOVEMENT");
    // Only the cancelled rows are looked up, not the live ones.
    expect(auditWhere.entityId).toEqual({ in: ["m-cancelled"] });

    const body = await res.json();
    const rows = body.data as { id: string; deletedByName?: string | null; deleteReason?: string | null }[];
    expect(rows.find((row) => row.id === "m-cancelled")).toMatchObject({
      deletedByName: "مهندس رضا",
      deleteReason: "اتسجلت مرتين بالغلط",
    });
    // A live row is left exactly as it was.
    expect(rows.find((row) => row.id === "m-live")).not.toHaveProperty("deleteReason");
  });

  it("leaves the reason empty when the audit row is gone", async () => {
    mocks.db.workshopPartMovement.findMany.mockResolvedValue([cancelled]);
    const res = await call("?includeDeleted=true");
    const body = await res.json();
    expect(body.data[0]).toMatchObject({ id: "m-cancelled", deletedByName: null, deleteReason: null });
  });

  it("counts the cancelled rows in the cards when the filter is on", async () => {
    await call("?includeDeleted=true");
    expect("deletedAt" in mocks.db.workshopPartMovement.count.mock.calls[0][0].where).toBe(false);
  });
});
