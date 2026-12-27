import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الرصيد السالب: الأرقام والسبب، مش المنع.
 *
 * Momen, 27/12: any payment voucher may take a treasury below zero, and the
 * system shows the numbers and takes a written reason instead of refusing. This
 * pins the posting itself: no reason, no post; with the reason, the box lands on
 * the negative balance and one balanced entry is written beside it.
 */
const mocks = vi.hoisted(() => {
  const tx = {
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    treasuryTransaction: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
    journalEntry: { create: vi.fn(), findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn() },
    journalEntryItem: { create: vi.fn(), createMany: vi.fn() },
    account: { findFirst: vi.fn(), findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    approvalLog: { create: vi.fn() },
    company: { findUnique: vi.fn() },
    expense: { create: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
  };
  return { tx, prisma: { $transaction: vi.fn() } };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));

import { postTreasuryTransaction } from "@/lib/treasury";
import { INSUFFICIENT_FUNDS_CONFIRM_CODE } from "@/lib/treasury-funds";

const TREASURY = {
  id: "tr-1",
  companyId: "c1",
  isActive: true,
  currency: "EGP",
  type: "CASH",
  name: "خزينة الشركة",
  currentBalance: 0,
  allowNegative: false,
  accountId: "acc-cash",
};

function input(overrides: Record<string, unknown> = {}) {
  return {
    companyId: "c1",
    treasuryId: TREASURY.id,
    direction: "OUT" as const,
    voucherType: "PAYMENT" as const,
    amount: 5,
    description: "مصروف تشغيلي",
    partyType: "EXPENSE" as const,
    expenseCategoryId: "cat-1",
    createdBy: "u1",
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.tx.treasury.findUnique.mockResolvedValue(TREASURY);
  mocks.tx.treasury.update.mockResolvedValue({ currentBalance: -5 });
  mocks.tx.treasuryTransaction.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "tt-1",
    createdAt: new Date("2026-12-27T09:00:00Z"),
    ...args.data,
  }));
  mocks.tx.expense.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "exp-1",
    ...args.data,
  }));
  mocks.tx.account.findFirst.mockImplementation(async (args: { where: Record<string, unknown> }) =>
    args.where.code === "5002"
      ? { id: "acc-expense", code: "5002", name: "مصاريف إدارية" }
      : { id: "acc-cash", code: "1001", name: "الصندوق" },
  );
  mocks.tx.journalEntry.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "je-1",
    ...args.data,
  }));
  mocks.tx.expenseCategory.findUnique.mockResolvedValue({
    id: "cat-1",
    companyId: "c1",
    name: "مصروفات تشغيلية",
  });
  mocks.tx.journalEntry.findFirst.mockResolvedValue(null);
  mocks.tx.auditLog.create.mockResolvedValue({});
  mocks.tx.approvalLog.create.mockResolvedValue({});
});

describe("a negative balance is allowed once the reason is written", () => {
  it("refuses while there is no written reason, and writes nothing", async () => {
    await expect(postTreasuryTransaction(mocks.tx as never, input())).rejects.toMatchObject({
      code: INSUFFICIENT_FUNDS_CONFIRM_CODE,
    });
    expect(mocks.tx.treasury.update).not.toHaveBeenCalled();
    expect(mocks.tx.treasuryTransaction.create).not.toHaveBeenCalled();
    expect(mocks.tx.journalEntry.create).not.toHaveBeenCalled();
  });

  it("does not refuse because the treasury's old switch is off", async () => {
    // allowNegative is false on this box: it used to be a hard stop. Momen's rule
    // (27/12) is that the accountant decides, so the reason is what allows it.
    const voucher = await postTreasuryTransaction(
      mocks.tx as never,
      input({ confirmInsufficientBalance: true, insufficientBalanceReason: "صرف تشغيلي ضروري" }),
    );
    expect(voucher.balanceAfter).toBe(-5);
  });

  it("lands the box on the negative balance and writes one balanced entry", async () => {
    await postTreasuryTransaction(
      mocks.tx as never,
      input({ confirmInsufficientBalance: true, insufficientBalanceReason: "صرف تشغيلي ضروري" }),
    );

    expect(mocks.tx.treasury.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { currentBalance: { increment: -5 } } }),
    );

    const entry = mocks.tx.journalEntry.create.mock.calls[0][0].data as {
      items: { create: { debit: number; credit: number }[] };
    };
    const debit = entry.items.create.reduce((sum, line) => sum + line.debit, 0);
    const credit = entry.items.create.reduce((sum, line) => sum + line.credit, 0);
    expect(debit).toBe(5);
    expect(credit).toBe(5);

    const audit = mocks.tx.approvalLog.create.mock.calls[0][0].data as { action: string; notes: string };
    expect(audit.action).toBe("TREASURY_PAYMENT_OVERDRAFT");
    expect(audit.notes).toContain("صرف تشغيلي ضروري");
  });
});
