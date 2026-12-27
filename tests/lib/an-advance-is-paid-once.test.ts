import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * السلفة بتتصرف مرة واحدة، والمعاينة بتعرض إذن الصرف نفسه.
 *
 * Pressing «تفعيل وصرف» posted a payment voucher and left the advance exactly as
 * it was: no disbursedAt, no status change, so the same button stayed on the row
 * and the same money could leave the box again. This test pins the stamp, the
 * refusal of a second payout, and the preview running the save on the
 * transaction it will roll back.
 */
const mocks = vi.hoisted(() => ({
  treasuryPost: vi.fn(async () => ({ id: "tx-1", voucherNumber: "PAY-2026-0040" })),
  auditTransaction: vi.fn(),
  previewTx: {
    name: "preview-tx",
    employeeAdvance: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findFirst: vi.fn() },
    treasury: { findFirst: vi.fn(), findUnique: vi.fn() },
  },
  tx: {
    employeeAdvance: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findFirst: vi.fn(async () => null) },
    treasury: { findFirst: vi.fn(async () => ({ id: "t1", name: "الخزينة", currentBalance: 1000 })), findUnique: vi.fn(async () => ({ currentBalance: 400 })) },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: { name: "global-prisma" } }));
vi.mock("@/lib/audit", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audit")>("@/lib/audit");
  return { ...actual, auditTransaction: mocks.auditTransaction };
});
vi.mock("@/lib/preview", () => ({
  previewInRollback: async (run: (tx: unknown) => Promise<unknown>) => run(mocks.previewTx),
}));
vi.mock("@/lib/treasury", async () => {
  const actual = await vi.importActual<typeof import("@/lib/treasury")>("@/lib/treasury");
  return { ...actual, postTreasuryTransaction: mocks.treasuryPost };
});

import { disburseAdvance } from "@/lib/services/hr/loan-advance-service";
import { previewAdvanceDisburse } from "@/lib/hr/preview-advance-disburse";

const advance = {
  id: "adv-1",
  companyId: "company3",
  employeeId: "emp-1",
  amount: 600,
  reason: "سلفة",
  status: "APPROVED",
  approvedBy: "u1",
  approvedAt: new Date("2026-12-01"),
  disbursedAt: null,
  disbursedBy: null,
  disbursementMethod: null,
  treasuryAccountId: "t1",
  Employee: { fullNameAr: "أحمد", fullName: "Ahmed", code: "E-1" },
};

describe("paying an advance", () => {
  beforeEach(() => {
    mocks.auditTransaction.mockReset();
    mocks.treasuryPost.mockClear();
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue(advance);
    mocks.tx.employeeAdvance.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...advance, ...data }));
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue(null);
    mocks.previewTx.employeeAdvance.findUnique.mockResolvedValue(advance);
    mocks.previewTx.employeeAdvance.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...advance, ...data }));
    // The guard asks for a POSTED payout; the window afterwards asks for the
    // voucher the rolled-back save just wrote. One mock answers both.
    mocks.previewTx.treasuryTransaction.findFirst.mockImplementation(async (args: { where?: { status?: string } }) =>
      args?.where?.status === "POSTED" ? null : { voucherNumber: "PAY-2026-0040", amount: 600, balanceAfter: 400 },
    );
    mocks.previewTx.treasury.findFirst.mockResolvedValue({ id: "t1", name: "الخزينة", currentBalance: 1000 });
    mocks.previewTx.treasury.findUnique.mockResolvedValue({ currentBalance: 400 });
  });

  it("stamps the advance paid and joins the caller's transaction", async () => {
    const paid = (await disburseAdvance("adv-1", "u1", "نقدي", "t1", mocks.tx as never)) as Record<string, unknown>;

    expect(mocks.treasuryPost).toHaveBeenCalledTimes(1);
    expect(paid.status).toBe("APPROVED");
    expect(paid.disbursedAt).toBeInstanceOf(Date);
    expect(paid.disbursedBy).toBe("u1");
    expect(paid.disbursementMethod).toBe("نقدي");
    // The preview's transaction, not a transaction of its own.
    expect(mocks.auditTransaction).not.toHaveBeenCalled();
  });

  it("refuses a second payout when the voucher is already in the books", async () => {
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue({ id: "tx-1", voucherNumber: "PAY-2026-0039" });

    await expect(disburseAdvance("adv-1", "u1", undefined, "t1", mocks.tx as never)).rejects.toThrow("مصروفة بالفعل");
    expect(mocks.treasuryPost).not.toHaveBeenCalled();
  });

  it("says it is already paid instead of answering 200 on a second press", async () => {
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue({ ...advance, disbursedAt: new Date("2026-12-27") });
    mocks.tx.treasuryTransaction.findFirst.mockResolvedValue({ voucherNumber: "PAY-2026-0034" });

    await expect(disburseAdvance("adv-1", "u1", undefined, "t1", mocks.tx as never)).rejects.toThrow("PAY-2026-0034");
    expect(mocks.treasuryPost).not.toHaveBeenCalled();
  });

  it("shows the voucher, the balance and the stamp before the save", async () => {
    const preview = await previewAdvanceDisburse({ advanceId: "adv-1", actorId: "u1" });

    const amount = (label: string) => preview.amounts.find((a) => a.label === label)?.value;
    expect(amount("مبلغ السلفة المصروف")).toBe(600);
    expect(amount("رصيد الخزينة قبل")).toBe(1000);
    expect(amount("رصيد الخزينة بعد")).toBe(400);
    expect(preview.effects.find((e) => e.label === "إذن الصرف")?.after).toBe("PAY-2026-0040");
    expect(preview.effects.find((e) => e.label === "حالة السلفة")?.after).toBe("APPROVED");
    expect(preview.party?.name).toBe("أحمد");
  });
});

describe("an advance created from the back office is stamped paid", () => {
  // Creating one posts the payout in the same transaction, so the record has to
  // carry the stamp: without it the row came back as «معتمد» and offered
  // «صرف من الخزينة» for money the creation had already paid.
  const source = readFileSync("src/lib/services/hr/loan-advance-service.ts", "utf8");

  it("stamps disbursedAt after the payout, never before it", () => {
    const start = source.indexOf("export async function requestAdvance");
    const block = source.slice(start, source.indexOf("Legacy helper", start));
    const payBlock = block.slice(block.indexOf("if (input.actorId) {"));
    expect(payBlock).toContain("disbursedAt: txDate");
    // The treasury refuses a payout for an advance that already reads as paid,
    // so stamping first would refuse the payment that creates the advance.
    expect(payBlock.indexOf("disbursedAt: txDate")).toBeGreaterThan(payBlock.indexOf("postTreasuryTransaction"));
  });
});
