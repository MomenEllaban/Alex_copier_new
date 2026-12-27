import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * تعديل مبلغ مصروف وخزينته تحت الصفر: السبب بيمشي مع العكس والسند الجديد.
 *
 * The edit reverses the old voucher and posts a new one. The new posting needs
 * the reader's written reason when the box is already below zero — the PUT used
 * to drop it, so the posting refused, the whole edit rolled back, and the screen
 * asked for the reason again and again while nothing ever saved.
 */
const mocks = vi.hoisted(() => ({
  prisma: {
    expense: { findUnique: vi.fn() },
    company: { findUnique: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
    investor: { findUnique: vi.fn() },
  },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  auditTransaction: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
  canActOnCompany: vi.fn(),
  postTreasuryTransaction: vi.fn(),
  reverseTreasuryTransaction: vi.fn(),
  tx: {
    treasuryTransaction: { findUnique: vi.fn(), update: vi.fn() },
    expense: { update: vi.fn(), findUniqueOrThrow: vi.fn() },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  claimAudit: mocks.claimAudit,
  recordAudit: mocks.recordAudit,
}));
vi.mock("@/lib/company-scope", () => ({
  canActOnCompany: mocks.canActOnCompany,
  canViewCompanyReport: vi.fn(() => true),
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    reverseTreasuryTransaction: mocks.reverseTreasuryTransaction,
  };
});
vi.mock("@/lib/prisma-errors", () => ({ traceError: () => 500 }));

import { PUT } from "@/app/api/expenses/[id]/route";
import { TreasuryError } from "@/lib/treasury";

const existing = {
  id: "exp-1",
  companyId: "c1",
  categoryId: "cat-1",
  category: "احبار",
  description: "سطر أحبار",
  amount: 2,
  date: new Date("2026-12-27T09:00:00Z"),
  treasuryId: "t1",
  treasuryTransaction: {
    id: "tt-1",
    partyType: "EXPENSE",
    investorId: null,
    isDeleted: false,
    status: "POSTED",
    reversedTransactionId: null,
    treasuryId: "t1",
  },
};

const call = (body: Record<string, unknown>) =>
  PUT(
    new Request("http://localhost/api/expenses/exp-1", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: "c1", categoryId: "cat-1", category: "احبار", description: "سطر أحبار", amount: 4, ...body }),
    }),
    { params: Promise.resolve({ id: "exp-1" }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT", companyId: "c1" });
  mocks.requireAuth.mockResolvedValue(null);
  mocks.canActOnCompany.mockReturnValue(true);
  mocks.prisma.expense.findUnique.mockResolvedValue(existing);
  mocks.prisma.company.findUnique.mockResolvedValue({ id: "c1" });
  mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat-1", companyId: "c1" });
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  mocks.tx.treasuryTransaction.findUnique.mockResolvedValue(existing.treasuryTransaction);
  mocks.tx.treasuryTransaction.update.mockResolvedValue({});
  mocks.tx.expense.update.mockResolvedValue({ ...existing, amount: 4 });
  mocks.reverseTreasuryTransaction.mockResolvedValue(undefined);
  mocks.postTreasuryTransaction.mockResolvedValue({ id: "tt-2", balanceAfter: -7 });
});

describe("editing an amount on a treasury that is already below zero", () => {
  it("carries the written reason into the new posting", async () => {
    const res = await call({ confirmInsufficientBalance: true, insufficientBalanceReason: "تعديل المبلغ" });
    expect(res.status).toBe(200);

    // The old voucher is reversed and the new one posted in the same run.
    expect(mocks.reverseTreasuryTransaction).toHaveBeenCalledTimes(1);
    const posted = mocks.postTreasuryTransaction.mock.calls[0][1];
    expect(posted.amount).toBe(4);
    expect(posted.confirmInsufficientBalance).toBe(true);
    expect(posted.insufficientBalanceReason).toBe("تعديل المبلغ");
  });

  it("does not invent a reason when the reader gave none", async () => {
    mocks.postTreasuryTransaction.mockRejectedValue(
      new TreasuryError("الرصيد لا يكفي", "INSUFFICIENT_TREASURY_BALANCE_CONFIRM_REQUIRED", 409),
    );
    const res = await call({});
    expect(res.status).toBe(409);
    const posted = mocks.postTreasuryTransaction.mock.calls[0][1];
    expect(posted.confirmInsufficientBalance).toBe(false);
    expect(posted.insufficientBalanceReason).toBeUndefined();
  });
});
