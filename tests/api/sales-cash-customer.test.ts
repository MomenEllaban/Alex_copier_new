import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db = {
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    engineer: { findUnique: vi.fn() },
    product: { count: vi.fn() },
    warehouse: { findFirst: vi.fn() },
    $transaction: vi.fn(),
  };
  return { db, requirePageAccess: vi.fn() };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: vi.fn(),
  requirePageAccess: mocks.requirePageAccess,
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { POST } from "@/app/api/sales/route";

const gm = { id: "u1", role: "GENERAL_MANAGER" };
const post = (body: object) =>
  POST(
    new Request("http://localhost/api/sales", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: "co1",
        orderType: "SPARE_PART_SALE",
        orderDate: "2026-12-26",
        items: [{ productId: "p1", quantity: 1, unitPrice: 100 }],
        ...body,
      }),
    }),
  );

describe("a cash sale with no customer is booked on the cash-sale card (T17)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.db.company.findUnique.mockResolvedValue({ id: "co1" });
    mocks.db.warehouse.findFirst.mockResolvedValue(null);
  });

  it("resolves CASH-000 instead of refusing the invoice", async () => {
    mocks.db.customer.findUnique.mockResolvedValue({ id: "cash1" });

    const response = await post({ paymentMethod: "CASH" });
    const body = await response.json();

    expect(mocks.db.customer.findUnique).toHaveBeenCalledWith({ where: { code: "CASH-000" }, select: { id: true } });
    expect(body.code).not.toBe("SALE_FIELDS_REQUIRED");
    expect(body.code).not.toBe("CUSTOMER_REQUIRED");
  });

  it("refuses in Arabic when the cash-sale card is missing, and names the field", async () => {
    mocks.db.customer.findUnique.mockResolvedValue(null);

    const response = await post({ paymentMethod: "CASH" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("CUSTOMER_REQUIRED");
    expect(body.fieldErrors.customerId).toBe("العميل مطلوب");
  });

  it("still refuses a credit sale with no customer, naming the customer field", async () => {
    const response = await post({ paymentMethod: "CREDIT" });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe("SALE_FIELDS_REQUIRED");
    expect(body.fieldErrors.customerId).toBe("مطلوب: العميل");
    expect(mocks.db.customer.findUnique).not.toHaveBeenCalled();
  });
});
