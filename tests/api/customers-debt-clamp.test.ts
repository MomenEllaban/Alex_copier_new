import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * رصيد العميل ما بيتكتبش على الكارت لوحده.
 *
 * These tests used to assert that a debt typed on the customer form was clamped
 * and written onto the customer row. That write was the defect: the company-scoped
 * screens read the balance from the ledger, so a debt typed at create showed as
 * zero to the accountant and as the typed figure to a group user. The debt is now
 * an opening line — the same writer the opening-balances screen uses for a customer
 * — and an edit can no longer type over the balance at all.
 */
const mocks = vi.hoisted(() => ({
  prisma: {
    customer: { create: vi.fn(), update: vi.fn(), findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    customerLedger: { upsert: vi.fn() },
    $transaction: vi.fn(),
  },
  opening: vi.fn(),
  requireAuth: vi.fn(),
  requirePageAccess: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/accounting/customer-opening-line", () => ({
  postCustomerOpeningLine: mocks.opening,
  resolveCustomerOpeningAccounts: vi.fn(),
  applyCustomerOpeningBalance: vi.fn(),
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  // Action guards delegate to the page guard: these tests decide who is
  // allowed, not which action, and the page answer is what they mean.
  requireAction: (page: string) => mocks.requirePageAccess(page),
  requireAnyAction: (page: string) => mocks.requirePageAccess(page),
}));

import { POST } from "@/app/api/customers/route";
import { PUT } from "@/app/api/customers/[id]/route";

const gm = { id: "gm_1", role: "GENERAL_MANAGER" };

const jsonRequest = (url: string, method: string, body: object) =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const baseCustomer = {
  id: "c1", name: "خالد", totalDebt: 500, remainingDebt: 500,
  companyName: null, contactPerson: null, phone: null, email: null, address: null,
  customerType: "INDIVIDUAL", taxNumber: null, creditLimit: 0,
  gpsLat: null, gpsLng: null, tradeRegister: null, paymentTerms: null,
  companyId: null, whatsapp: null, city: null, governorate: null,
  createdAt: "2026-01-01", updatedAt: "2026-01-01",
};

describe("customers debt is an opening line, not a column", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requirePageAccess.mockResolvedValue(gm);
    mocks.prisma.$transaction.mockImplementation(async (run: (tx: unknown) => unknown) => run(mocks.prisma));
    mocks.prisma.customer.create.mockResolvedValue({ ...baseCustomer, id: "new-customer" });
    mocks.prisma.customer.findUnique.mockResolvedValue(baseCustomer);
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company-a" });
    mocks.opening.mockResolvedValue({ entryId: "je-1", amount: 700, balanceBefore: 0, balanceAfter: 700 });
  });

  it("POST never writes the debt onto the customer row", async () => {
    await POST(jsonRequest("http://localhost/api/customers", "POST", {
      name: "مدين",
      companyId: "company-a",
      totalDebt: 700,
      remainingDebt: 700,
    }));
    const arg = mocks.prisma.customer.create.mock.calls[0][0];
    expect(arg.data.totalDebt).toBe(0);
    expect(arg.data.remainingDebt).toBe(0);
  });

  it("POST posts the typed debt as an opening line in the same transaction", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company-a" });
    const res = await POST(jsonRequest("http://localhost/api/customers", "POST", {
      name: "مدين",
      companyId: "company-a",
      totalDebt: 700,
      remainingDebt: 700,
    }));
    expect(res.status).toBe(201);
    expect(mocks.opening).toHaveBeenCalledTimes(1);
    const call = mocks.opening.mock.calls[0][1];
    expect(call.amount).toBe(700);
    expect(call.companyId).toBe("company-a");
    expect(call.customerId).toBe("new-customer");
  });

  it("POST clamps a negative debt to zero and posts nothing", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company-a" });
    const res = await POST(jsonRequest("http://localhost/api/customers", "POST", {
      name: "سالب",
      companyId: "company-a",
      totalDebt: -500,
      remainingDebt: -700,
    }));
    expect(res.status).toBe(201);
    expect(mocks.opening).not.toHaveBeenCalled();
  });

  it("POST creates a ledger row for an inline customer with no debt", async () => {
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "company-a" });
    const res = await POST(jsonRequest("http://localhost/api/customers", "POST", {
      name: "Inline customer",
      companyId: "company-a",
    }));
    expect(res.status).toBe(201);
    expect(mocks.prisma.customerLedger.upsert).toHaveBeenCalledWith({
      where: { customerId_companyId: { customerId: "new-customer", companyId: "company-a" } },
      update: {},
      create: { customerId: "new-customer", companyId: "company-a", balance: 0 },
    });
  });

  it("PUT refuses to type over the balance", async () => {
    const res = await PUT(
      jsonRequest("http://localhost/api/customers/c1", "PUT", { totalDebt: 100, remainingDebt: 100 }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("BALANCE_NEEDS_A_VOUCHER");
    expect(mocks.prisma.customer.update).not.toHaveBeenCalled();
  });

  it("PUT accepts the same balance the form sent back", async () => {
    mocks.prisma.customer.update.mockResolvedValue({ ...baseCustomer });
    const res = await PUT(
      jsonRequest("http://localhost/api/customers/c1", "PUT", { totalDebt: 500, remainingDebt: 500, notes: "ملاحظة" }),
      { params: Promise.resolve({ id: "c1" }) },
    );
    expect(res.status).toBe(200);
    const arg = mocks.prisma.customer.update.mock.calls[0][0];
    expect(arg.data).not.toHaveProperty("totalDebt");
    expect(arg.data).not.toHaveProperty("remainingDebt");
  });
});
