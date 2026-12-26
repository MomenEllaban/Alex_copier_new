import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  prisma: {
    company: { findUnique: vi.fn() },
    employee: { findUnique: vi.fn() },
    department: { findUnique: vi.fn(), create: vi.fn() },
  },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));

import { POST } from "@/app/api/hr/departments/route";

function post(body: unknown) {
  return POST(
    new Request("http://localhost/api/hr/departments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

describe("POST /api/hr/departments — the code is an identifier", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue({ id: "gm1", role: "GENERAL_MANAGER", companyId: null });
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company1" });
    mocks.prisma.department.findUnique.mockResolvedValue(null);
    mocks.prisma.department.create.mockResolvedValue({ id: "dept-new" });
  });

  it("refuses an Arabic name typed into the code field", async () => {
    const response = await post({ code: "المبيعات", name: "Sales", nameAr: "المبيعات", companyId: "company1" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("INVALID_DEPARTMENT_CODE");
    expect(body.field).toBe("code");
    expect(mocks.prisma.department.create).not.toHaveBeenCalled();
  });

  it("refuses a code with a space inside it", async () => {
    const response = await post({ code: "ACC 1", name: "Accounting", nameAr: "المحاسبة", companyId: "company1" });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_DEPARTMENT_CODE");
    expect(mocks.prisma.department.create).not.toHaveBeenCalled();
  });

  it("saves a latin code with a dash, and keeps the Arabic name in its own column", async () => {
    const response = await post({ code: "ACC-1", name: "Accounting", nameAr: "المحاسبة", companyId: "company1" });

    expect(response.status).toBeLessThan(400);
    expect(mocks.prisma.department.create).toHaveBeenCalledWith({
      data: { code: "ACC-1", name: "Accounting", nameAr: "المحاسبة", managerId: null, companyId: "company1" },
    });
  });
});
