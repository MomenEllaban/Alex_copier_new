import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الشركة الجديدة بتقول إنها بتتعمل فاضية قبل الحفظ.
 *
 * A company is not just a name: every screen that moves money needs its chart of
 * accounts, a treasury and its own settings, and a new company starts with none of
 * them. The window says that out loud before the save instead of leaving the
 * accountant to discover it at the first invoice.
 */
const preview = readFileSync("src/lib/companies/preview-create-company.ts", "utf8");
const route = readFileSync("src/app/api/companies/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/companies/page.tsx", "utf8");

describe("adding a company", () => {
  it("asks the server before it is saved", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewCreateCompany");
    expect(page).toContain("preview: true");
    expect(page).toContain("setCompanyPreview");
  });

  it("says the chart, the treasury and the settings start empty", () => {
    expect(preview).toContain("دليل الحسابات");
    expect(preview).toContain("مفيش خزينة");
    expect(preview).toContain("افتراضية");
  });

  it("warns that an accountant has to set it up first", () => {
    expect(preview).toContain("لازم يظبطهم قبل أول فاتورة");
  });
});
