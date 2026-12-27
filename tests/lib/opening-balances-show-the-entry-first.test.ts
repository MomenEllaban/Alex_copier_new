import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الأرصدة الافتتاحية بتعرض القيد قبل ما يتسجل.
 *
 * Posting opening balances writes one dated entry — customers, stock and cash on
 * the debit side, suppliers on the credit, and the rest to «3900 أرصدة افتتاحية»
 * — and then writes each customer's card and ledger, each supplier's ledger,
 * each treasury's opening balance and each shelf's quantity. The screen used to
 * ask a yes/no question with a text list; it now shows the entry line by line,
 * the balancing figure and what else moves.
 */
const preview = readFileSync("src/lib/accounting/preview-opening-balances.ts", "utf8");
const route = readFileSync("src/app/api/opening-balances/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounts/opening-balances/page.tsx", "utf8");

describe("posting opening balances", () => {
  it("asks the server for the entry before it posts", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewOpeningBalances(");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setPreview(data)");
  });

  it("shows the entry the save wrote, line by line, with the balancing figure", () => {
    expect(preview).toContain("postOpeningBalances({ companyId, body, client: tx as never })");
    expect(preview).toContain("entry.items.map");
    expect(preview).toContain("الفرق على حساب الأرصدة الافتتاحية");
  });

  it("says what else it writes, from the lines the save stored", () => {
    expect(preview).toContain("بطاقات العملاء والخزائن والأرفف");
    expect(preview).toContain('byKind("CUSTOMER")');
    expect(preview).toContain('byKind("STOCK")');
  });

  it("posts the same body the window was built from", () => {
    expect(page).toContain("const openingPayload = () => ({");
    expect(page).toContain("body: JSON.stringify(openingPayload()),");
    expect(page).toContain('JSON.stringify({ ...openingPayload(), action: "preview" })');
  });
});
