import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * إلغاء السلفة وسدادها نقداً بيعرضوا الفلوس قبل الحفظ.
 *
 * Cancelling an advance that was paid reverses its payout, so cash comes back
 * into the box; repaying it takes cash in and closes it so payroll stops
 * deducting. Both used to be a plain «متأكد؟». The windows now show the balance
 * either way, the voucher that moves, and the status change — from the same
 * cancel and repay running inside the transaction the window throws away.
 */
const mocks = vi.hoisted(() => ({
  cancel: vi.fn(),
  repay: vi.fn(),
  tx: {
    employeeAdvance: { findUnique: vi.fn(), update: vi.fn() },
    treasuryTransaction: { findFirst: vi.fn(), findMany: vi.fn(async () => []) },
    treasury: { findFirst: vi.fn(async () => ({ id: "t1", name: "الخزينة", currentBalance: -300 })), findUnique: vi.fn(async () => ({ currentBalance: 0 })) },
  },
}));

vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/preview", () => ({
  previewInRollback: async (run: (tx: unknown) => Promise<unknown>) => run(mocks.tx),
}));
vi.mock("@/lib/services/hr/loan-advance-service", async () => {
  const actual = await vi.importActual<typeof import("@/lib/services/hr/loan-advance-service")>(
    "@/lib/services/hr/loan-advance-service",
  );
  return { ...actual, cancelAdvance: mocks.cancel, repayAdvance: mocks.repay };
});

import { previewAdvanceCancel } from "@/lib/hr/preview-advance-cancel";
import { previewAdvanceRepay } from "@/lib/hr/preview-advance-repay";

const advance = {
  id: "adv-1",
  companyId: "company3",
  employeeId: "emp-1",
  amount: 300,
  reason: "سلفة",
  status: "APPROVED",
  disbursedAt: new Date("2026-12-27"),
  treasuryAccountId: "t1",
  payrollItemId: null,
  Employee: { fullNameAr: "م. رضا", fullName: "Reza", code: "EMP-001" },
};

describe("advance cancel and repay windows", () => {
  beforeEach(() => {
    mocks.cancel.mockReset();
    mocks.repay.mockReset();
    mocks.tx.employeeAdvance.findUnique.mockResolvedValue(advance);
    mocks.tx.treasuryTransaction.findFirst.mockImplementation(async (args: { where?: { voucherType?: string } }) =>
      args?.where?.voucherType === "PAYMENT"
        ? { id: "tx-1", voucherNumber: "PAY-2026-0034", reversedTransactionId: null }
        : { voucherNumber: "RCV-2026-0052", amount: 300, balanceAfter: 0 },
    );
    mocks.cancel.mockResolvedValue({ ...advance, status: "REJECTED" });
    mocks.repay.mockResolvedValue({ ...advance, status: "COMPLETED" });
  });

  it("shows the payout being reversed and the cash coming back", async () => {
    const preview = await previewAdvanceCancel({ advanceId: "adv-1", actorId: "u1" });

    const amount = (label: string) => preview.amounts.find((a) => a.label === label)?.value;
    expect(amount("مبلغ السلفة الملغاة")).toBe(300);
    expect(amount("رصيد الخزينة قبل")).toBe(-300);
    expect(amount("رصيد الخزينة بعد")).toBe(0);
    expect(preview.effects.find((e) => e.label === "حالة السلفة")?.after).toBe("REJECTED");
    expect(preview.effects.find((e) => e.label === "إذن الصرف الأصلي")?.before).toBe("PAY-2026-0034");
    // The cancel joined the window's transaction rather than opening its own.
    expect(mocks.cancel.mock.calls[0][3]).toBe(mocks.tx);
  });

  it("shows the receipt and the balance going up when the money is handed back", async () => {
    const preview = await previewAdvanceRepay({ advanceId: "adv-1", actorId: "u1" });

    const amount = (label: string) => preview.amounts.find((a) => a.label === label)?.value;
    expect(amount("المبلغ المستلم نقداً")).toBe(300);
    expect(amount("رصيد الخزينة بعد")).toBe(0);
    expect(preview.effects.find((e) => e.label === "سند الاستلام")?.after).toBe("RCV-2026-0052");
    expect(preview.effects.find((e) => e.label === "حالة السلفة")?.after).toBe("COMPLETED");
    expect(preview.effects.find((e) => e.label === "خصم الرواتب")?.after).toContain("اتقفلت");
    expect(mocks.repay.mock.calls[0][3]?.client).toBe(mocks.tx);
  });
});
