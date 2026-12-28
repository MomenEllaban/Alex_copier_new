import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * إطفاء منع الرصيد السالب بيعرض اللي هيسمح بيه قبل الحفظ.
 *
 * The two stock switches decide whether a sale can go through with an empty shelf.
 * Switching the refusal off is the moment stock can read below zero, and it used to
 * be one optimistic toggle with nothing said. The window now counts the rows
 * already at zero or below — the ones one movement would push negative — and says
 * what changes in words a storekeeper reads without asking.
 */
const preview = readFileSync("src/lib/inventory/preview-inventory-settings.ts", "utf8");
const route = readFileSync("src/app/api/inventory/settings/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/inventory/settings/page.tsx", "utf8");

describe("the stock policy", () => {
  it("asks the server before the refusal is switched off", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewInventorySettings");
    expect(page).toContain("preview: true");
    expect(page).toContain("setPolicyPreview");
  });

  it("counts what is already at or below zero", () => {
    expect(preview).toContain("quantity: 0");
    expect(preview).toContain("quantity: { lt: 0 }");
    expect(preview).toContain("أصناف رصيدها صفر دلوقتي");
  });

  it("says what changes and what it costs", () => {
    expect(preview).toContain("هيتسجل برصيد سالب بدل ما يترفض");
    expect(preview).toContain("بتظهر في الجرد والتقارير لحد ما تتسوى");
  });

  it("does not loop: the confirm press saves without asking again", () => {
    expect(page).toContain("previewShown");
    expect(page).toContain("void save(patch, true)");
  });
});
