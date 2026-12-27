import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * عكس الأرصدة الافتتاحية بيعرض اللي هيرجع قبل ما يرجّعه.
 *
 * The reversal writes a mirror entry and puts every customer card, supplier
 * ledger, treasury opening figure and shelf back where the posting found them.
 * The screen used to ask a yes/no question and then reverse; now the window runs
 * the reversal inside a transaction it throws away, so the counts and the mirror
 * entry it shows are the ones the save writes.
 */
const preview = readFileSync("src/lib/accounting/preview-opening-reverse.ts", "utf8");
const service = readFileSync("src/lib/accounting/opening-reverse-service.ts", "utf8");
const route = readFileSync("src/app/api/opening-balances/reverse/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounts/opening-balances/page.tsx", "utf8");

describe("reversing the opening entry", () => {
  it("asks the server for the reversal before it runs it", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewOpeningReverse({ companyId })");
    expect(page).toContain('setPreviewKind("reverse")');
    expect(page).toContain("void reverseOpening(true)");
  });

  it("runs the save's own reversal inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("reverseOpeningBalances({ companyId, client: tx as never })");
    expect(service).toContain("export async function reverseOpeningBalances");
    expect(route).toContain("reverseOpeningBalances({ companyId })");
  });

  it("says what goes back and that the original entry stays in the books", () => {
    expect(preview).toContain("أرصدتهم بترجع زي ما كانت");
    expect(preview).toContain("الرصيد الافتتاحي بيرجع صفر");
    expect(preview).toContain("العكس مش بيمسح القيد الأصلي");
  });
});
