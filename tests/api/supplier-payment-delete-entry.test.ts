import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    treasuryTransaction: { findFirst: vi.fn(async () => null) },
    supplierPayment: { deleteMany: vi.fn(), delete: vi.fn() },
    purchaseOrder: { update: vi.fn() },
    approvalLog: { create: vi.fn() },
    auditLog: { create: vi.fn(async () => ({ id: "audit-1" })) },
    journalEntry: {
      findMany: vi.fn(async () => []),
      create: vi.fn(async () => ({ id: "je-1" })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  };
  return {
    prisma: {
      supplierPayment: { findUnique: vi.fn() },
      $transaction: vi.fn(),
    },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    softDeleteTreasuryTransaction: vi.fn(),
    tx,
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/treasury", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/treasury")>();
  return { ...actual, softDeleteTreasuryTransaction: mocks.softDeleteTreasuryTransaction };
});

import { DELETE } from "@/app/api/suppliers/[id]/payments/[paymentId]/route";

const params = { params: Promise.resolve({ id: "s1", paymentId: "sp1" }) };
const req = (body: unknown) =>
  new Request("http://localhost/api/suppliers/s1/payments/sp1", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

/**
 * A supplier payment with no treasury voucher still posted its own entry.
 *
 * Removing the row on its own left the books saying the supplier had been paid
 * while the payable had come back: the worst of both. The entry is closed out
 * with a reversal that carries the reason, and the original stays in the ledger.
 */
describe("DELETE supplier payment with no voucher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(
      async (cb: (tx: typeof mocks.tx) => Promise<unknown>) => cb(mocks.tx),
    );
    mocks.requireAction.mockResolvedValue({ id: "user-gm", role: "GENERAL_MANAGER" });
    mocks.prisma.supplierPayment.findUnique.mockResolvedValue({
      id: "sp1",
      supplierId: "s1",
      companyId: "company1",
      purchaseOrderId: null,
      amount: 500,
      paymentDate: new Date("2026-12-20"),
      paymentMethod: "CASH",
      docNumber: null,
      notes: null,
      purchaseOrder: null,
    });
  });

  it("closes the payment's own entry out with a reversal", async () => {
    mocks.tx.journalEntry.findMany.mockImplementation(async (args: { where?: { referenceType?: unknown } }) => {
      const type = args?.where?.referenceType;
      const isPayment = type === "SUPPLIER_PAYMENT"
        || (typeof type === "object" && type !== null && Array.isArray((type as { in?: string[] }).in)
          && (type as { in: string[] }).in.includes("SUPPLIER_PAYMENT"));
      if (!isPayment) return [];
      return [
        {
          companyId: "company1",
          items: [
            { accountId: "acc-payable", debit: 500, credit: 0 },
            { accountId: "acc-cash", debit: 0, credit: 500 },
          ],
        },
      ];
    });

    const res = await DELETE(req({ reason: "الدفعة مسجلة مرتين" }), params);
    expect(res.status).toBe(200);

    expect(mocks.tx.journalEntry.create).toHaveBeenCalledTimes(1);
    const data = mocks.tx.journalEntry.create.mock.calls[0][0].data;
    expect(data.referenceType).toBe("SUPPLIER_PAYMENT_REVERSAL");
    expect(data.referenceId).toBe("sp1");
    expect(data.description).toBe("الدفعة مسجلة مرتين");
    expect(data.items.create).toEqual([
      { accountId: "acc-payable", debit: 0, credit: 500 },
      { accountId: "acc-cash", debit: 500, credit: 0 },
    ]);
    expect(mocks.tx.journalEntry.deleteMany).not.toHaveBeenCalled();
  });
});
