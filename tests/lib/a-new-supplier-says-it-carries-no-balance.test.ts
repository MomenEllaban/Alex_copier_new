import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * المورد الجديد بيقول إن الكارت مش بيحمل رصيد.
 *
 * A supplier carries no balance of his own: what the company owes him comes from
 * his purchases and his payments, and his opening balance only ever arrives from
 * the opening-balances screen. The window says that, so nobody waits for a debt to
 * appear from the card.
 */
const preview = readFileSync("src/lib/suppliers/preview-create-supplier.ts", "utf8");
const route = readFileSync("src/app/api/suppliers/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/suppliers/page.tsx", "utf8");

describe("adding a supplier", () => {
  it("asks the server before it is written", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewCreateSupplier");
    expect(page).toContain("preview: true");
    expect(page).toContain("setSupplierPreview");
  });

  it("says the card carries no balance and where the opening one comes from", () => {
    expect(preview).toContain("المورد ما لوش رصيد من الكارت");
    expect(preview).toContain("شاشة الأرصدة الافتتاحية");
  });
});
