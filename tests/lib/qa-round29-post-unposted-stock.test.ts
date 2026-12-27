import { describe, expect, it } from "vitest";
import { readFileSync } from "fs";
import path from "path";

/**
 * The way out of the warning.
 *
 * Opening stock that arrived after the opening entry sits on the shelf with no
 * value in the ledger. The screen says so; a warning with no way out is worse
 * than none, so this posts the missing part as a supplementary entry — one per
 * product, carrying the product as its reference, which is what makes a second
 * click post nothing at all.
 */

const root = path.resolve(__dirname, "../..");
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const route = read("src/app/api/opening-balances/stock/route.ts");
const service = read("src/lib/accounting/opening-stock-service.ts");
const page = read("src/app/(dashboard)/accounts/opening-balances/page.tsx");

describe("the supplementary entry", () => {
  it("posts the missing value only, inventory debited and 3900 credited", () => {
    expect(service).toContain('export const OPENING_STOCK_REF = "OPENING_BALANCE_STOCK";');
    expect(service).toContain('{ accountId: inventory, debit: candidate.value, credit: 0 },');
    expect(service).toContain('{ accountId: equity.id, debit: 0, credit: candidate.value },');
    expect(service).toContain("referenceId: candidate.productId,");
  });

  it("a product already posted is skipped, so pressing twice posts nothing", () => {
    expect(service).toContain("const ids = [...openingQty.keys()].filter((id) => !alreadyPosted.has(id));");
    expect(service).toContain("export async function postOpeningStock(input: {");
    expect(service).toContain("openingStockCandidates(");
    expect(route).toContain('message: "مفيش مخزون افتتاحي غير مرحّل');
  });

  it("only products whose sole movement is an opening-in count", () => {
    expect(service).toContain('rows.filter((row) => row.movementType !== "OPENING_IN")');
    expect(service).toContain('if (row.movementType !== "OPENING_IN" || realMoved.has(row.productId)) continue;');
  });

  it("the value is purchase price times units, and a zero value is not posted", () => {
    expect(service).toContain("value: Math.round(unitCost * quantity * 100) / 100,");
    expect(service).toContain(".filter((candidate) => candidate.value > 0);");
  });

  it("it is guarded and audited like the opening entry itself", () => {
    expect(route).toContain('requireAction("companies", "edit")');
    expect(route).toContain("canActOnCompany(actor as CompanyScopedActor, companyId)");
    // The save itself lives in the service, so the window can run the same one.
    expect(service).toContain("auditTransaction(runOn");
    expect(route).toContain("postOpeningStock({ companyId, productIds: body?.productIds })");
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewOpeningStock({ companyId, productIds: body?.productIds })");
  });
});

describe("the screen offers it next to the warning", () => {
  it("the button carries the amount and shows the products before it posts", () => {
    expect(page).toContain('t("ui.postUnpostedStockValue", { p1: money(state.unpostedStock.value) })');
    expect(page).toContain('body: JSON.stringify({ companyId, action: "preview" })');
    expect(page).toContain('setPreviewKind("stock")');
    expect(page).toContain("void postUnpostedStock(true)");
  });

  it("it hides when there is nothing to post", () => {
    expect(page).toContain("disabled={postingStock || state.unpostedStock.value <= 0}");
  });

  it("a second press is answered, not treated as a failure", () => {
    expect(page).toContain('toast.info(data?.message ?? t("ui.nothingLeftToPost"));');
  });

  it("both languages carry the words", () => {
    const ar = JSON.parse(read("src/i18n/ar.json"));
    const en = JSON.parse(read("src/i18n/en.json"));
    expect(ar.ui.postUnpostedStockValue).toContain("{p1}");
    expect(ar.ui.postUnpostedStockConfirm).toContain("{p2}");
    expect(en.ui.postUnpostedStockTitle).toBeTruthy();
  });
});
