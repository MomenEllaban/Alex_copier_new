import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * الخزينة تحت الصفر: المعاينة تحذّر، مش ترفض.
 *
 * Momen, 27/12: a payment voucher may take a treasury below zero, and the system
 * shows the numbers and asks for a written reason instead of refusing. The save
 * already did that. The preview did not: it ran the same posting, the posting
 * refused for the missing confirmation, and the screen turned that 409 into
 * «مقدرناش نجهّز معاينة الأثر» with a dead green button — so the warning the
 * rule is made of was unreachable.
 */
const mocks = vi.hoisted(() => {
  const tx = {
    treasury: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn(), upsert: vi.fn() },
    treasuryTransaction: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() },
    journalEntry: { create: vi.fn(), findFirst: vi.fn(), count: vi.fn(), findMany: vi.fn() },
    journalEntryItem: { create: vi.fn(), createMany: vi.fn() },
    account: { findFirst: vi.fn(), findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
    company: { findUnique: vi.fn() },
    customer: { findUnique: vi.fn(), update: vi.fn() },
    supplier: { findUnique: vi.fn() },
    investor: { findUnique: vi.fn() },
    expense: { create: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
    expenseCategory: { findUnique: vi.fn() },
    accountingPeriod: { findFirst: vi.fn() },
    periodLock: { findFirst: vi.fn() },
  };
  return {
    tx,
    prisma: {
      treasury: { findUnique: vi.fn(), findFirst: vi.fn() },
      $transaction: vi.fn(),
    },
    postTreasuryTransaction: vi.fn(),
    postTreasuryTransfer: vi.fn(),
  };
});

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: vi.fn(async () => ({ id: "u1", role: "ACCOUNTANT", companyId: "c1" })),
  requireAuth: vi.fn(async () => null),
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/company-scope", () => ({
  getTreasuryReadScope: vi.fn(),
  resolveTreasuryTargetCompany: vi.fn((_actor: unknown, cid: string | null) => cid || "c1"),
  canActInTreasuryCompany: vi.fn(() => true),
}));
vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/preview", () => ({
  previewInRollback: vi.fn(async (run: (tx: unknown) => Promise<unknown>) => run(mocks.tx)),
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return {
    ...actual,
    postTreasuryTransaction: mocks.postTreasuryTransaction,
    postTreasuryTransfer: mocks.postTreasuryTransfer,
  };
});

import { POST as previewPOST } from "@/app/api/treasury/transactions/preview/route";
import { TreasuryError } from "@/lib/treasury";
import { INSUFFICIENT_FUNDS_CONFIRM_CODE } from "@/lib/treasury-funds";

const TREASURY = { id: "tr-1", name: "خزينة الشركة", currentBalance: 0 };

function paymentBody(extra: Record<string, unknown> = {}) {
  return {
    companyId: "c1",
    treasuryId: "tr-1",
    voucherType: "PAYMENT",
    partyType: "EXPENSE",
    expenseCategoryId: "cat-1",
    amount: 5,
    description: "مصروف تشغيلي",
    ...extra,
  };
}

function post(url: string, body: Record<string, unknown>) {
  return new Request(`http://localhost${url}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.treasury.findUnique.mockResolvedValue(TREASURY);
  mocks.prisma.treasury.findFirst.mockResolvedValue(TREASURY);
  mocks.tx.treasury.findUnique.mockResolvedValue(TREASURY);
  mocks.tx.treasury.update.mockResolvedValue({ currentBalance: -5 });
  mocks.tx.treasuryTransaction.create.mockImplementation(async (args: { data: Record<string, unknown> }) => ({
    id: "tt-1",
    voucherNumber: null,
    balanceAfter: -5,
    ...args.data,
  }));
  mocks.tx.journalEntry.findFirst.mockResolvedValue({
    entryNumber: "JE-2026-0001",
    items: [
      { debit: 5, credit: 0, account: { name: "مصاريف إدارية" } },
      { debit: 0, credit: 5, account: { name: "الصندوق" } },
    ],
  });
});

describe("the preview warns about an overdraft instead of refusing it", () => {
  it("answers 200 with the numbers and asks the save for a written reason", async () => {
    mocks.postTreasuryTransaction.mockResolvedValue({
      id: "tt-1",
      voucherNumber: null,
      balanceAfter: -5,
      partyType: "EXPENSE",
      companyId: "c1",
    });

    const res = await previewPOST(post("/api/treasury/transactions/preview", paymentBody()));

    expect(res.status).toBe(200);
    const data = await res.json();
    // The shortfall, the balance it lands on, and what happens next.
    expect(data.warnings.join(" ")).toContain("هيبقى");
    expect(data.warnings.join(" ")).toContain("سبب الصرف");
    expect(data.amounts.find((a: { label: string }) => a.label === "الخزينة بعد العملية").value).toBe(-5);
    // The preview is rolled back, so the confirmation it writes is a marker,
    // never the reader's own reason.
    const sent = mocks.postTreasuryTransaction.mock.calls[0][1];
    expect(sent.confirmInsufficientBalance).toBe(true);
    expect(sent.insufficientBalanceReason).toBeTruthy();
  });

  it("still hands back a refusal that is not an overdraft", async () => {
    mocks.postTreasuryTransaction.mockRejectedValue(
      new TreasuryError("الفترة المحاسبية مقفولة", "PERIOD_LOCKED", 409),
    );

    const res = await previewPOST(post("/api/treasury/transactions/preview", paymentBody()));

    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.code).toBe("PERIOD_LOCKED");
  });
});
