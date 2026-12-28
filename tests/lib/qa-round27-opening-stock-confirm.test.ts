import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * A product with an opening quantity could not be saved from the screen.
 *
 * The API answered 409 OPENING_STOCK_CONFIRMATION_REQUIRED with the numbers in
 * the body, the form printed the refusal and stopped, and every further click
 * sent the same request again — so the only way to create such an item was to
 * skip the quantity and post it from another screen. The screen now puts the
 * numbers in front of the person and sends the same request with the
 * confirmation, the way the treasury overdraft panel already works.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const page = read("src/app/(dashboard)/products/page.tsx");
const api = read("src/app/api/products/route.ts");

describe("the opening-stock question reaches the screen", () => {
  it("the API says what it wants confirmed, in numbers", () => {
    expect(api).toContain('code: "OPENING_STOCK_CONFIRMATION_REQUIRED"');
    expect(api).toContain("openingStock: { quantity: quantityValue, unitCost, value: openingStockValue }");
    expect(api).toContain("body.confirmOpeningStock !== true");
  });

  it("the form catches the code instead of printing and stopping", () => {
    expect(page).toContain('data?.code === "OPENING_STOCK_CONFIRMATION_REQUIRED"');
    expect(page).toContain("setOpeningPreview(impact)");
    expect(page).toContain("<ImpactPreviewDialog");
  });

  it("it sends the same request again with the confirmation", () => {
    expect(page).toContain('send(openingConfirmed ? { confirmOpeningStock: true } : {})');
    expect(page).toContain("handleSubmit(null, true)");
  });

  it("the numbers shown are the server's, not the form's", () => {
    // The server sends the same figures in the shared window's shape.
    expect(api).toContain("impact: {");
    expect(api).toContain("قيمة المخزون الداخلة");
    expect(page).toContain("const impact = data?.impact as ImpactPreview | undefined;");
  });

  it("the save button is not left spinning behind the question", () => {
    // setSaving(false) before the window opens, and a finally that always puts
    // it back.
    expect(page).toContain("setSaving(false);\n        // The server sends the same numbers");
    expect(page).toContain("} finally {\n      setSaving(false);\n    }");
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.openingStockTitle).toBeTruthy();
    expect(ar.ui.openingStockConfirm).toContain("{p1}");
    expect(ar.ui.openingStockConfirm).toContain("{p3}");
    expect(en.ui.openingStockConfirmAction).toContain("opening stock");
  });
});

describe("no save button is left spinning behind a confirmation", () => {
  it("the purchase form stops the spinner before asking about the treasury", () => {
    const purchases = read("src/app/(dashboard)/purchases/page.tsx");
    expect(purchases).toContain("setSaving(false);\n        const acceptance = await askOverdraftAcceptance(askReason, data);");
    expect(purchases).toContain("setSaving(true);\n        ({ response, data } = await send(acceptance));");
  });

  it("the cash voucher stops it too, for both questions", () => {
    const voucher = read("src/components/treasury/TreasuryVoucherWorkspace.tsx");
    expect(voucher).toContain("setSubmitting(false);\n        const acceptance = await askOverdraftAcceptance(askReason, data);");
    expect(voucher).toContain("setSubmitting(false);\n        const ok = await confirmAction({");
    // and every path still ends with it cleared
    expect(voucher).toContain("setSubmitting(false);\n      voucherSave.end();\n    }\n  };");
  });
});
