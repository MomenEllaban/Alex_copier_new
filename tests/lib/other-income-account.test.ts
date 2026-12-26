import { describe, expect, it, vi } from "vitest";

const posted: { lines: { accountId: string; debit?: number; credit?: number }[] }[] = [];

vi.mock("@/lib/accounting/journal", () => ({
  postJournalEntry: vi.fn(async (_tx: unknown, input: { lines: never[] }) => {
    posted.push({ lines: input.lines });
    return "je-1";
  }),
  resolveAccountId: vi.fn(async () => "acc-x"),
  AccountingError: class extends Error {},
}));

import { postTreasuryVoucherJournal } from "@/lib/treasury-journal";

function tx(created: string[]) {
  return {
    journalEntry: { deleteMany: async () => ({ count: 0 }) },
    treasury: { findUnique: async () => ({ accountId: "cash-1", name: "خزينة" }) },
    account: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => {
        if (where.code === "4900" || where.name) return null;
        if (where.code === "1900") return { id: "acc-suspense" };
        return null;
      },
      create: async ({ data }: { data: { code: string } }) => {
        created.push(data.code);
        return { id: "acc-other-income" };
      },
    },
    customer: { findUnique: async () => null },
    expenseCategory: { findUnique: async () => null },
  };
}

const base = {
  id: "tx-9",
  voucherNumber: "RCV-2026-0099",
  companyId: "c1",
  treasuryId: "t1",
  amount: 500,
  transactionDate: new Date("2026-12-26"),
  voucherType: "RECEIPT",
};

describe("other income on a receipt", () => {
  it("creates 4900 and credits it for money coming in", async () => {
    posted.length = 0;
    const created: string[] = [];
    await postTreasuryVoucherJournal(tx(created) as never, { ...base, direction: "IN", partyType: "OTHER" } as never);

    expect(created).toEqual(["4900"]);
    expect(posted[0].lines).toEqual([
      { accountId: "cash-1", debit: 500, credit: 0 },
      { accountId: "acc-other-income", debit: 0, credit: 500 },
    ]);
  });

  it("keeps an unattributed payment on the suspense account", async () => {
    posted.length = 0;
    const created: string[] = [];
    await postTreasuryVoucherJournal(tx(created) as never, { ...base, direction: "OUT", partyType: "OTHER" } as never);

    expect(created).toEqual([]);
    expect(posted[0].lines).toEqual([
      { accountId: "acc-suspense", debit: 500, credit: 0 },
      { accountId: "cash-1", debit: 0, credit: 500 },
    ]);
  });
});
