import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A sale price typed by mistake has to be removable.
 *
 * The edit route threw away a tier set that arrived empty (`data.pricingTiers =
 * undefined`), so a product kept a price nobody could delete from the screen:
 * every sale then opened at that price, and the only way back was the database.
 * An empty set is a clearing — `{}` — not a missing value.
 */
const mocks = vi.hoisted(() => {
  const tx = { product: { update: vi.fn(async () => ({ id: "p1" })) } };
  return {
    tx,
    prisma: { product: { findUnique: vi.fn(), findFirst: vi.fn(), update: vi.fn() } },
    requireAction: vi.fn(),
    requireAuth: vi.fn(),
    auditTransaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    recordAudit: vi.fn(),
    claimAudit: vi.fn(),
  };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.prisma }));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: mocks.requireAuth,
  requirePageAccess: vi.fn(),
  requireAction: mocks.requireAction,
}));
vi.mock("@/lib/audit", () => ({
  auditTransaction: mocks.auditTransaction,
  recordAudit: mocks.recordAudit,
  claimAudit: mocks.claimAudit,
}));
vi.mock("@/lib/company-scope", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/company-scope")>();
  return { ...actual, canViewCompanyReport: () => true };
});
vi.mock("@/lib/record-usage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/record-usage")>();
  return { ...actual, productUsage: vi.fn(async () => ({ live: 0, details: [] })) };
});

import { PUT } from "@/app/api/products/[id]/route";

const params = { params: Promise.resolve({ id: "p1" }) };
const put = (body: unknown) =>
  new Request("http://localhost/api/products/p1", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const EMPTY_TIERS = { newCustomer: "", legacyCustomer: "", jumlaMachines: "", jumlaParts: "", sectori: "", engineer: "" };

const written = () => mocks.tx.product.update.mock.calls.at(-1)?.[0] as { data: Record<string, unknown> };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.product.findUnique.mockResolvedValue({
    id: "p1",
    name: "حبر كيوسيرا",
    companyId: "company1",
    isActive: true,
    sku: null,
    description: null,
    minStock: 0,
  });
  mocks.requireAction.mockResolvedValue({ id: "u1", name: "مهندس رضا", role: "GENERAL_MANAGER", companyId: "company1" });
  mocks.requireAuth.mockResolvedValue({ id: "u1" });
});

describe("clearing sale prices from the product screen", () => {
  it("clears every tier when the whole set arrives empty", async () => {
    const res = await PUT(put({ pricingTiers: EMPTY_TIERS }), params);
    expect(res.status).toBe(200);
    expect(written().data.pricingTiers).toEqual({});
  });

  it("keeps the tiers that were given a price", async () => {
    await PUT(put({ pricingTiers: { ...EMPTY_TIERS, jumlaMachines: "5000" } }), params);
    expect(written().data.pricingTiers).toEqual({
      newCustomer: null,
      legacyCustomer: null,
      jumlaMachines: 5000,
      jumlaParts: null,
      sectori: null,
      engineer: null,
    });
  });

  it("leaves the tiers alone when the request says nothing about them", async () => {
    await PUT(put({ retailPrice: 7000 }), params);
    expect(written().data).not.toHaveProperty("pricingTiers");
    expect(written().data.retailPrice).toBe(7000);
  });

  it("accepts an emptied wholesale or retail price", async () => {
    await PUT(put({ wholesalePrice: null, retailPrice: "" }), params);
    expect(written().data.wholesalePrice).toBeNull();
    expect(written().data.retailPrice).toBeNull();
  });
});
