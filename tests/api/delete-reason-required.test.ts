import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    department: { findUnique: vi.fn(), delete: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  db.$transaction = vi.fn(async (fn: any) => fn(db));
  return { db, requireAction: vi.fn(), requireAuth: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requireAction: mocks.requireAction,
}));

import { DELETE } from "@/app/api/hr/departments/[id]/route";

const call = (body?: object) =>
  DELETE(
    new Request("http://localhost/api/hr/departments/d1", {
      method: "DELETE",
      ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    }),
    { params: Promise.resolve({ id: "d1" }) } as never,
  );

describe("deleting a department takes a reason (T3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "u1", role: "GENERAL_MANAGER", companyId: "co1" });
    mocks.db.department.findUnique.mockResolvedValue({ id: "d1", companyId: "co1", name: "IT", _count: { Employees: 0 } });
  });

  it("refuses with a named field when no reason is given", async () => {
    const response = await call();
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("REASON_REQUIRED");
    expect(body.fieldErrors.reason).toBe("السبب مطلوب");
    expect(mocks.db.department.delete).not.toHaveBeenCalled();
  });

  it("deletes and records the reason in the change log", async () => {
    const response = await call({ reason: "القسم اتضاف مرتين بالغلط" });

    expect(response.status).toBe(200);
    expect(mocks.db.department.delete).toHaveBeenCalledWith({ where: { id: "d1" } });
    expect(mocks.db.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ action: "DELETE", entity: "Department" }) }),
    );
  });
});
