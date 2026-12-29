import { describe, expect, it } from "vitest";
import { PAGE_GUIDES, pageGuideIds } from "@/lib/page-guides";
import { guides } from "@/lib/guides-content";

/**
 * The «شرح الصفحة» button has to open the explanation that belongs to the
 * screen. A screen may open more than one — the opening-balances screen opens
 * on a customer's opening balance and keeps the screen-wide guide beside it —
 * and every id has to exist in both languages, or the button silently vanishes.
 */
const mapped = Object.values(PAGE_GUIDES).flat();

describe("the page help opens the explanation that belongs to the screen", () => {
  it("points only at guides that exist in Arabic and English", () => {
    const ar = new Set(guides.ar.sections.map((section) => section.id));
    const en = new Set(guides.en.sections.map((section) => section.id));
    expect(mapped.filter((id) => !ar.has(id))).toEqual([]);
    expect(mapped.filter((id) => !en.has(id))).toEqual([]);
  });

  it("opens the opening-balances screen on the customer opening balance", () => {
    expect(pageGuideIds("/accounts/opening-balances")).toEqual(["customer-opening-balance", "opening-balances"]);
    expect(pageGuideIds("/accounts/opening-balances/")).toEqual(["customer-opening-balance", "opening-balances"]);
  });

  it("keeps a one-guide screen a one-item list", () => {
    expect(pageGuideIds("/customers")).toEqual(["customer-payments"]);
    expect(pageGuideIds("/")).toEqual(["dashboard"]);
  });

  it("says nothing for a screen with no guide", () => {
    expect(pageGuideIds("/nowhere")).toEqual([]);
  });
});
