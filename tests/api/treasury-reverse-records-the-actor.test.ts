import { beforeEach, describe, expect, it, vi } from "vitest";
import { currentAuditActor, setAuditActor } from "@/lib/audit-context";

const mocks = vi.hoisted(() => ({
  db: { treasuryTransaction: { findUnique: vi.fn() }, $transaction: vi.fn() },
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  reverse: vi.fn(),
  writeTreasuryAudit: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
}));
vi.mock("@/lib/company-scope", () => ({ canActInTreasuryCompany: () => true }));
vi.mock("@/lib/treasury", () => ({
  TreasuryError: class extends Error {},
  softDeleteTreasuryTransaction: vi.fn(),
  reverseTreasuryTransaction: mocks.reverse,
  editTreasuryTransaction: vi.fn(),
  writeTreasuryAudit: mocks.writeTreasuryAudit,
  voucherEffectCompanyId: () => "company1",
}));

import { POST } from "@/app/api/treasury/transactions/[id]/route";

const callReverse = (body: Record<string, unknown>) =>
  POST(
    new Request("http://localhost/api/treasury/transactions/tx1", { method: "POST", body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: "tx1" }) },
  );

/**
 * Reversing a voucher from the treasury screen is a person's decision, so the
 * log has to name the person and the screen it came from. The reversal used to
 * be written with no user at all: the change log showed «النظام» for work an
 * accountant had ordered from «الخزينة», and the voucher's own log named him —
 * two answers to the same question, one of them wrong.
 */
describe("a treasury reversal records who did it and from where", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The real guard fills the audit store while it resolves the user; the mock
    // does the same so the route is exercised as it runs in production.
    mocks.requireAction.mockImplementation(async () => {
      setAuditActor({ id: "u1", name: "عمرو صابر", role: "ACCOUNTANT", companyId: "company1", screen: "/treasury" });
      return { id: "u1", name: "عمرو صابر" };
    });
    mocks.db.treasuryTransaction.findUnique.mockResolvedValue({ id: "tx1", companyId: "company1" });
    mocks.db.$transaction.mockImplementation((run: (tx: unknown) => unknown) =>
      run({ treasuryTransaction: { create: vi.fn(), update: vi.fn() } }),
    );
    mocks.reverse.mockImplementation(async () => {
      // The reversal writes through the same request, so whatever the hook sees
      // here is what every row of the reversal carries.
      captured = currentAuditActor();
      return { id: "reversal1", voucherNumber: "PAY-2026-0100" };
    });
    mocks.writeTreasuryAudit.mockResolvedValue(undefined);
  });

  let captured: ReturnType<typeof currentAuditActor> = null;

  it("carries the user and the screen into the reversal's own writes", async () => {
    const response = await callReverse({ action: "reverse", reason: "عكس إذن مكرر" });
    expect(response.status).toBe(201);
    expect(captured).toMatchObject({ id: "u1", name: "عمرو صابر", role: "ACCOUNTANT", screen: "/treasury" });
  });

  it("records the reversal in the treasury log as a reversal by that user", async () => {
    await callReverse({ action: "reverse", reason: "عكس إذن مكرر" });
    expect(mocks.writeTreasuryAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        transactionId: "tx1",
        action: "REVERSE",
        actorId: "u1",
        reason: "عكس إذن مكرر",
      }),
    );
  });

  it("refuses a reversal with no reason, so the log never says «عكس» without a why", async () => {
    const response = await callReverse({ action: "reverse", reason: "  " });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "REVERSE_REASON_REQUIRED" });
    expect(mocks.reverse).not.toHaveBeenCalled();
  });
});
