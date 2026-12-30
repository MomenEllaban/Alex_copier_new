import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * مساهمة بدون خزينة: القيد مدين أرصدة افتتاحية / دائن مستحق للمستثمرين،
 * والخزينة وحساب الصندوق 1001 ما بيتحركوش خالص.
 *
 * The investor's money was spent on the business before the system existed, so
 * the honest recording is opening balances against what the company owes him.
 * Posting a cash receipt instead would show money in the box that is not there,
 * and every cash report afterwards would be wrong.
 */

const mocks = vi.hoisted(() => {
  const tx = {
    account: { findFirst: vi.fn(), create: vi.fn(async () => ({ id: "acc-1950-new" })) },
    journalEntry: { create: vi.fn(async () => ({ id: "je-1" })), count: vi.fn(async () => 0) },
    investor: { create: vi.fn(async () => ({ id: "inv-1", name: "مستثمر تيست بدون خزينة", distributions: [] })) },
  };
  return {
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    requirePageAccess: vi.fn(),
    canActInTreasuryCompany: vi.fn(() => true),
    postTreasuryTransaction: vi.fn(async () => ({ id: "tx-1", voucherNumber: "RCV-1" })),
    auditTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    tx,
    db: {
      company: { findUnique: vi.fn(async () => ({ id: "company2" })) },
      treasury: { findFirst: vi.fn(async () => ({ id: "tr-1", name: "خزينة الشركة" })) },
    },
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: mocks.requirePageAccess,
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/audit", () => ({ auditTransaction: mocks.auditTransaction }));
vi.mock("@/lib/treasury", () => ({ postTreasuryTransaction: mocks.postTreasuryTransaction }));
vi.mock("@/lib/company-scope", () => ({
  canActInTreasuryCompany: mocks.canActInTreasuryCompany,
  reportCompanyIds: vi.fn(() => null),
}));

import { POST } from "@/app/api/investors/route";
import { postOpeningCapitalEntry } from "@/lib/investors/capital-posting";

function post(body: Record<string, unknown>) {
  return POST(
    new Request("http://localhost/api/investors", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

const base = {
  name: "مستثمر تيست بدون خزينة",
  companyId: "company2",
  investedAmount: 500000,
  monthlyProfit: 5000,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.requireAction.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
  mocks.requireAuth.mockResolvedValue({ id: "u1", role: "ACCOUNTANT" });
  mocks.canActInTreasuryCompany.mockReturnValue(true);
  // 1950 مساهمات مستثمرين بدون خزينة / 2100 مستحق للمستثمرين
  mocks.tx.account.findFirst.mockImplementation(async ({ where }: { where: { code: string } }) =>
    where.code === "1950" ? { id: "acc-1950" } : where.code === "2100" ? { id: "acc-2100" } : null,
  );
});

describe("POST /api/investors — contribution without treasury", () => {
  it("posts opening balances against the payable and moves no cash", async () => {
    const res = await post({ ...base, contributionType: "OPENING" });
    expect(res.status).toBeLessThan(300);

    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
    const created = mocks.tx.investor.create.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(created.data.capitalContributionType).toBe("OPENING");

    const entry = mocks.tx.journalEntry.create.mock.calls[0][0] as {
      data: { referenceType: string; items: { create: { accountId: string; debit: number; credit: number }[] } };
    };
    expect(entry.data.referenceType).toBe("INVESTOR_CAPITAL_OPENING");
    const lines = entry.data.items.create;
    expect(lines).toEqual([
      { accountId: "acc-1950", debit: 500000, credit: 0 },
      { accountId: "acc-2100", debit: 0, credit: 500000 },
    ]);
  });

  it("needs no treasury at all for an opening contribution", async () => {
    const res = await post({ ...base, contributionType: "OPENING" });
    expect(res.status).toBeLessThan(300);
    expect(mocks.db.treasury.findFirst).not.toHaveBeenCalled();
  });

  it("still takes a cash contribution into the treasury it is given", async () => {
    const res = await post({ ...base, contributionType: "CASH", treasuryId: "tr-1" });
    expect(res.status).toBeLessThan(300);
    expect(mocks.postTreasuryTransaction).toHaveBeenCalledTimes(1);
    expect(mocks.tx.journalEntry.create).not.toHaveBeenCalled();
    const created = mocks.tx.investor.create.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(created.data.capitalContributionType).toBe("CASH");
  });

  it("keeps the old tick box working when no type is sent", async () => {
    const res = await post({ ...base, postCapitalReceipt: false });
    expect(res.status).toBeLessThan(300);
    expect(mocks.postTreasuryTransaction).not.toHaveBeenCalled();
    expect(mocks.tx.journalEntry.create).not.toHaveBeenCalled();
    const created = mocks.tx.investor.create.mock.calls[0][0] as { data: Record<string, unknown> };
    expect(created.data.capitalContributionType).toBeNull();
  });
});

describe("postOpeningCapitalEntry", () => {
  const fakeTx = (options: { hasHolding?: boolean; hasPayable?: boolean } = {}) => {
    const { hasHolding = true, hasPayable = true } = options;
    const created: unknown[] = [];
    const accountCreates: unknown[] = [];
    return {
      created,
      accountCreates,
      tx: {
        account: {
          findFirst: async ({ where }: { where: { code: string } }) =>
            where.code === "1950"
              ? hasHolding
                ? { id: "acc-1950" }
                : null
              : where.code === "2100"
                ? hasPayable
                  ? { id: "acc-2100" }
                  : null
                : null,
          create: async (args: unknown) => {
            accountCreates.push(args);
            return { id: "acc-1950-new" };
          },
        },
        journalEntry: {
          create: async (args: unknown) => {
            created.push(args);
            return { id: "je-9" };
          },
          count: async () => 0,
        },
      },
    };
  };

  it("opens «مساهمات مستثمرين بدون خزينة» itself when the company chart lacks it", async () => {
    const { tx, accountCreates, created } = fakeTx({ hasHolding: false });
    const id = await postOpeningCapitalEntry(tx as never, {
      companyId: "c1",
      investorId: "inv-1",
      investorName: "مستثمر",
      amount: 1000,
    });
    expect(id).toBe("je-9");
    expect(accountCreates).toHaveLength(1);
    expect((accountCreates[0] as { data: Record<string, unknown> }).data).toMatchObject({
      code: "1950",
      name: "مساهمات مستثمرين بدون خزينة",
      accountType: "ASSET",
    });
    const entry = created[0] as { data: { items: { create: { accountId: string; debit: number }[] } } };
    expect(entry.data.items.create[0]).toMatchObject({ accountId: "acc-1950-new", debit: 1000 });
  });

  it("refuses instead of guessing when the investor payable account is missing", async () => {
    const { tx } = fakeTx({ hasPayable: false });
    await expect(
      postOpeningCapitalEntry(tx as never, {
        companyId: "c1",
        investorId: "inv-1",
        investorName: "مستثمر",
        amount: 1000,
      }),
    ).rejects.toThrow(/مستحق للمستثمرين/);
  });

  it("books nothing for a zero amount", async () => {
    const { tx } = fakeTx();
    const id = await postOpeningCapitalEntry(tx as never, {
      companyId: "c1",
      investorId: "inv-1",
      investorName: "مستثمر",
      amount: 0,
    });
    expect(id).toBeNull();
  });
});
