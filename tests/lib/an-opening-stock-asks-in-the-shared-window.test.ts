import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الصنف بكمية ابتدائية بيسأل في نفس النافذة اللي بيسأل بيها باقي السيستم.
 *
 * The product save already stopped for an opening quantity, but it asked with a
 * bare confirm built on the screen. The server now sends the same numbers in the
 * shape the shared window draws — quantity, unit cost, the value that lands on
 * 1200 against 3900 — so the question is the app's one window.
 */
const route = readFileSync("src/app/api/products/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/products/page.tsx", "utf8");

describe("a product with an opening quantity", () => {
  it("sends the question in the shared shape", () => {
    expect(route).toContain("impact: {");
    expect(route).toContain("OPENING_STOCK_CONFIRMATION_REQUIRED");
    expect(page).toContain("setOpeningPreview(impact)");
    expect(page).toContain("<ImpactPreviewDialog");
  });

  it("names the value and the entry it posts", () => {
    expect(route).toContain("1200 المخزون");
    expect(route).toContain("3900 أرصدة افتتاحية");
    expect(route).toContain("قيمة المخزون الداخلة");
  });

  it("saves with the confirmation the server asked for", () => {
    expect(page).toContain("confirmOpeningStock: true");
    expect(page).toContain("handleSubmit(null, true)");
  });
});
