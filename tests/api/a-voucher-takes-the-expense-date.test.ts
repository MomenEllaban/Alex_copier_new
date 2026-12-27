import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * سند الخزينة بياخد تاريخ المصروف على كل المسارات.
 *
 * A batch save used to stamp the voucher with "now" while an edit stamped it
 * with the expense's date, so the same expense landed in a different place in
 * the treasury statement depending on which path wrote it — two reports that
 * disagree later. One rule now: the document date is the expense date.
 */
const mocks = vi.hoisted(() => ({
  postTreasuryTransaction: vi.fn(),
  validateTreasuryForCompany: vi.fn(),
  ensureDefaultTreasury: vi.fn(),
  prisma: { expense: { findUnique: vi.fn() }, company: { findUnique: vi.fn() }, expenseCategory: { findUnique: vi.fn() }, investor: { findUnique: vi.fn() } },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  auditTransaction: vi.fn(),
  claimAudit: vi.fn(),
  recordAudit: vi.fn(),
  canActOnCompany: vi.fn(),
  reverseTreasuryTransaction: vi.fn(),
  tx: {
    treasuryTransaction: { findUnique: vi.fn(), update: vi.fn() },
    expense: { create: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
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
vi.mock("@/lib/company-scope", () => ({ canActOnCompany: mocks.canActOnCompany, canViewCompanyReport: vi.fn(() => true) }));
vi.mock("@/lib/prisma-errors", () => ({ traceError: () => 500 }));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    reverseTreasuryTransaction: mocks.reverseTreasuryTransaction,
    validateTreasuryForCompany: mocks.validateTreasuryForCompany,
    ensureDefaultTreasury: mocks.ensureDefaultTreasury,
  };
});

import { createExpensesInTx } from "@/lib/expenses/create-expenses";
import { PUT } from "@/app/api/expenses/[id]/route";

const expenseDate = new Date("2026-12-27T09:00:00Z");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.validateTreasuryForCompany.mockResolvedValue("t1");
  mocks.postTreasuryTransaction.mockResolvedValue({ id: "tt-new", voucherNumber: "PAY-1" });
  mocks.auditTransaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
  mocks.requireAction.mockResolvedValue({ id: "user-reza", name: "مهندس رضا", role: "ADMIN" });
  mocks.canActOnCompany.mockReturnValue(true);
});

describe("سند الخزينة بياخد تاريخ المصروف", () => {
  it("حفظ دفعة: السند بتاريخ المصروف نفسه", async () => {
    mocks.tx.expense.create.mockResolvedValue({
      id: "exp-1",
      date: expenseDate,
      amount: 4,
      companyId: "c1",
      treasuryId: "t1",
    });

    await createExpensesInTx(mocks.tx as never, {
      companyId: "c1",
      items: [{ category: "احبار", description: "سطر أحبار", amount: 4 }],
      createdBy: "user-reza",
    });

    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    const posted = mocks.postTreasuryTransaction.mock.calls[0][1] as { transactionDate?: Date };
    expect(posted.transactionDate).toEqual(expenseDate);
  });

  it("تعديل: السند الجديد بنفس تاريخ المصروف، زى الحفظ بالظبط", async () => {
    mocks.prisma.expense.findUnique.mockResolvedValue({
      id: "exp-1",
      companyId: "c1",
      categoryId: "cat-1",
      category: "احبار",
      description: "سطر أحبار",
      amount: 2,
      date: expenseDate,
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
    });
    mocks.prisma.company.findUnique.mockResolvedValue({ id: "c1" });
    mocks.prisma.expenseCategory.findUnique.mockResolvedValue({ id: "cat-1", companyId: "c1" });
    mocks.tx.treasuryTransaction.findUnique.mockResolvedValue({
      id: "tt-1",
      partyType: "EXPENSE",
      investorId: null,
      expenseId: "exp-1",
      status: "POSTED",
      treasuryId: "t1",
      direction: "OUT",
      voucherType: "PAYMENT",
    });
    mocks.tx.treasuryTransaction.update.mockResolvedValue({});
    mocks.tx.expense.update.mockImplementation(async (args: { data: { date?: Date } }) => ({
      id: "exp-1",
      date: args.data.date,
      amount: 4,
    }));
    mocks.reverseTreasuryTransaction.mockResolvedValue({});

    const request = new Request("http://localhost/api/expenses/exp-1", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        companyId: "c1",
        categoryId: "cat-1",
        category: "احبار",
        description: "سطر أحبار",
        amount: 4,
        date: "2026-12-27",
      }),
    });
    const response = await PUT(request, { params: Promise.resolve({ id: "exp-1" }) });
    expect(response.status).toBe(200);

    const posted = mocks.postTreasuryTransaction.mock.calls[0][1] as { transactionDate?: Date };
    const written = mocks.tx.expense.update.mock.calls[0][0] as { data: { date: Date } };
    expect(posted.transactionDate).toEqual(written.data.date);
    expect(posted.transactionDate).toEqual(new Date("2026-12-26T22:00:00.000Z"));
  });
});
