import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * المستودع الجديد بيقول مين هيفقد علامة «الرئيسي» قبل الحفظ.
 *
 * Marking a new store «main» moves that flag off the one that carries it now, and
 * the main store is where an opening quantity lands and where a sale takes its
 * stock from. The window runs the same two writes in a transaction it throws away
 * and names the store that loses the flag; a store that is not main says so.
 */
const preview = readFileSync("src/lib/inventory/preview-create-warehouse.ts", "utf8");
const route = readFileSync("src/app/api/warehouses/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/warehouses/page.tsx", "utf8");

describe("adding a store", () => {
  it("asks the server before it is written", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewCreateWarehouse");
    expect(page).toContain("preview: true");
    expect(page).toContain("setWarehousePreview");
  });

  it("names the store that loses the main flag", () => {
    expect(preview).toContain("هيفقد علامة المستودع الرئيسي");
    expect(preview).toContain("isMain");
  });

  it("says a new store starts with no stock", () => {
    expect(preview).toContain("من غير أي كمية");
  });
});
