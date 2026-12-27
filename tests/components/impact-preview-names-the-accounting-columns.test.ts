import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * عمودا القيد في نافذة معاينة الأثر: «مدين» و«دائن».
 *
 * The impact card showed «آجل» over the credit column because it borrowed
 * `ui.credit`, which is the payment method (a credit sale). An accountant reading
 * that over a journal column reads a sale, not a credit. The journal screen and
 * the customer statement already name the columns «مدين» and «دائن».
 */
function ar(): { ui: Record<string, string> } {
  return JSON.parse(readFileSync("src/i18n/ar.json", "utf8"));
}

function en(): { ui: Record<string, string> } {
  return JSON.parse(readFileSync("src/i18n/en.json", "utf8"));
}

describe("the impact preview names the journal columns the accounting way", () => {
  it("uses «مدين» and «دائن» over the journal table", () => {
    const source = readFileSync("src/components/ImpactPreviewDialog.tsx", "utf8");
    expect(source).toContain('t("ui.debit")');
    expect(source).toContain('t("ui.credit_3")');
    // The payment-method word must not stand over a journal column.
    expect(source).not.toContain('t("ui.credit")');
  });

  it("keeps the words themselves in the dictionary", () => {
    expect(ar().ui.debit).toBe("مدين");
    expect(ar().ui.credit_3).toBe("دائن");
    // The payment method keeps its own word, which is why the column cannot use it.
    expect(ar().ui.credit).toBe("آجل");
    expect(en().ui.debit).toBe("Debit");
    expect(en().ui.credit_3).toBe("Credit");
  });
});
