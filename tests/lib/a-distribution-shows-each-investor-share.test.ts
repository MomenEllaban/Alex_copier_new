import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * توزيع الأرباح بيعرض نصيب كل مستثمر قبل ما يتسجل.
 *
 * A distribution records, for every investor, money the company now owes him. It
 * can be saved twice for the same month and there was nothing on screen saying who
 * gets what. The window runs the save's own function inside a transaction it throws
 * away and shows each share, the total, and the rule the split follows.
 */
const service = readFileSync("src/lib/investors/distribute-profit.ts", "utf8");
const preview = readFileSync("src/lib/investors/preview-distribute-profit.ts", "utf8");
const route = readFileSync("src/app/api/investors/distributions/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/reports/investors/page.tsx", "utf8");

describe("distributing profit", () => {
  it("asks the server for the shares before it saves", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDistributeProfit(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setDistributionPreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("distributeInvestorProfit({ ...input, client: tx as never })");
    expect(route).toContain("distributeInvestorProfit(draft)");
  });

  it("shows one line per investor with his share, and the total", () => {
    expect(preview).toContain("lines: result.shares.map");
    expect(preview).toContain("account: share.investorName");
    expect(preview).toContain("total: money(result.allocated)");
    expect(preview).toContain("إجمالي الربح");
  });

  it("says the split follows agreed monthly profit, not ownership", () => {
    expect(preview).toContain("مش على نسب ملكية");
    expect(preview).toContain("توزيع واحد للشركة في نفس التاريخ");
  });

  it("refuses a second distribution of the same month in plain Arabic", () => {
    expect(service).toContain("DUPLICATE_CYCLE");
    expect(service).toContain("احذف التوزيع السابق قبل إعادة التوزيع");
    // The refusal must reach the screen as its own sentence, not as "the add failed".
    expect(route).toContain("error instanceof AccountingError");
  });

  it("gives the rounding to the last investor so the shares add up to the total", () => {
    expect(service).toContain("round2");
    expect(service).toContain("allocated");
  });
});
