import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * حفظ سياسات الرواتب بيعرض اللي بيتغير قبل الحفظ.
 *
 * Settings move no cash by themselves, but every figure on the next sheet comes
 * out of them: the daily rate behind an absence deduction, the overtime rate,
 * the insurance shares, the tax exemption, whether attendance deducts at all.
 * The window lists what changed, old against new, and what each change does.
 */
const preview = readFileSync("src/lib/hr/preview-hr-settings.ts", "utf8");
const route = readFileSync("src/app/api/hr/settings/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/hr/payroll/page.tsx", "utf8");

describe("saving the payroll policies", () => {
  it("asks the server for the difference before saving", () => {
    expect(route).toContain('body.action === "preview"');
    expect(route).toContain("previewHrSettingsSave(");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setSettingsPreview(");
  });

  it("says what each setting does to the next sheet", () => {
    expect(preview).toContain("بيحدد أجر اليوم اللي بيتخصم عنده الغياب");
    expect(preview).toContain("كل ساعة إضافي بتتحسب بأجر الساعة × المعامل");
    expect(preview).toContain("من الكشف الجاي كل غياب وكل تأخير");
    expect(preview).toContain("الكشوف المحسوبة قبل كده مش بتتغير لوحدها");
  });

  it("says out loud when nothing changed", () => {
    expect(preview).toContain("مفيش أي تغيير في القيم");
  });

  it("counts the changes as a count, not money", () => {
    expect(preview).toContain('label: "عدد الإعدادات اللي بتتغير", value: changes.length, format: "count"');
  });
});
