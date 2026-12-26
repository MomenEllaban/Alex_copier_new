import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * مستحق المورد قبل أمر الشراء وبعده.
 *
 * The purchase form could say what this order leaves unpaid, but not whether
 * that changed anything for the supplier: a 1,000 credit order on a supplier who
 * was already owed 711,000 looked like it moved nothing. The form asks this
 * route for his balance as his statement reads it, and shows before → after.
 */
const mocks = vi.hoisted(() => ({
  requireAction: vi.fn(),
  requireAuth: vi.fn(),
  balance: vi.fn(),
}));

vi.mock("@/lib/auth-helpers", () => ({
  requireAction: mocks.requireAction,
  requirePageAccess: mocks.requireAction,
  requireAuth: mocks.requireAuth,
}));
vi.mock("@/lib/treasury-party-balance", () => ({ getTreasuryPartyBalance: mocks.balance }));

import { GET } from "@/app/api/purchases/supplier-balance/route";

const actor = { id: "u1", role: "GENERAL_MANAGER" };
const ask = (qs: string) =>
  GET(new Request(`http://localhost/api/purchases/supplier-balance?${qs}`));

describe("the supplier's balance for the purchase form", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireAction.mockResolvedValue(actor);
  });

  it("answers with what he is owed, read from his statement", async () => {
    mocks.balance.mockResolvedValue({ partyName: "أسعد", standing: "PAYABLE", primaryAmount: 711000 });
    const res = await ask("companyId=company1&supplierId=sup1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      supplierId: "sup1",
      companyId: "company1",
      name: "أسعد",
      payable: 711000,
    });
    expect(mocks.balance).toHaveBeenCalledWith({
      companyId: "company1",
      partyType: "SUPPLIER",
      partyId: "sup1",
    });
  });

  it("reads a settled supplier as zero, never as a negative balance", async () => {
    mocks.balance.mockResolvedValue({ partyName: "أسعد", standing: "SETTLED", primaryAmount: 0 });
    expect((await (await ask("companyId=company1&supplierId=sup1")).json()).payable).toBe(0);
    mocks.balance.mockResolvedValue({ partyName: "أسعد", standing: "RECEIVABLE", primaryAmount: 500 });
    expect((await (await ask("companyId=company1&supplierId=sup1")).json()).payable).toBe(0);
  });

  it("needs both the company and the supplier before it answers", async () => {
    const res = await ask("companyId=company1");
    expect(res.status).toBe(400);
    expect(mocks.balance).not.toHaveBeenCalled();
  });

  it("answers only a caller who may record a purchase", async () => {
    mocks.requireAction.mockResolvedValue(null);
    mocks.requireAuth.mockResolvedValue(null);
    const res = await ask("companyId=company1&supplierId=sup1");
    expect(res.status).toBe(401);
    expect(mocks.balance).not.toHaveBeenCalled();
  });
});

describe("the form and the confirm window both show it", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

  it("the payment terms block prints the supplier's before and after", () => {
    const page = read("src/app/(dashboard)/purchases/page.tsx");
    expect(page).toContain("/api/purchases/supplier-balance?");
    expect(page).toContain('t("ui.supplierBalanceBeforeAfter"');
    // A credit order adds the unpaid part; a cash order leaves the balance alone.
    expect(page).toContain("livePurchaseTotals.isCredit ? livePurchaseTotals.remaining : 0");
    // And the screen says where the figure comes from.
    expect(page).toContain('t("ui.theSupplierBalanceComesFrom")');
  });

  it("the preview window carries the same line, read from the same service", () => {
    const route = read("src/app/api/purchases/route.ts");
    expect(route).toContain("getTreasuryPartyBalance");
    expect(route).toContain("مستحق للمورد");
    expect(route).toContain("Math.max(0, total - paid)");
  });
});
