import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * T1 — the internal sale copied the destination company's selling price into the
 * «سعر الشراء الداخلي» field, so a part that cost 150 moved between companies at
 * 1,000, and a part with no cost saved at zero without a word.
 */
const page = fs.readFileSync(
  path.join(process.cwd(), "src/app/(dashboard)/sales/page.tsx"),
  "utf8",
);
const ar = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/i18n/ar.json"), "utf8"));
const en = JSON.parse(fs.readFileSync(path.join(process.cwd(), "src/i18n/en.json"), "utf8"));

describe("internal sale prices", () => {
  it("defaults the internal price to the item's cost, never to the tier price", () => {
    const block = page.slice(page.indexOf("const updateInterRow ="), page.indexOf("const handleInterFromCompanyChange"));
    expect(block).toContain("merged.internalPrice = product.purchasePrice ? String(product.purchasePrice) : \"\"");
    // The tier price is the destination's selling price and belongs to the unit
    // price only.
    expect(block).not.toContain("merged.internalPrice = String(getProductTierPrice(");
  });

  it("refuses to save a line whose cost is missing, naming the item", () => {
    expect(page).toContain('toastError(t("ui.interCostMissing", { p1: missing.join(" · ") }))');
    expect(ar.ui.interCostMissing).toContain("تكلفة الصنف غير مسجلة");
    expect(en.ui.interCostMissing).toContain("cost is not recorded");
  });
});
