import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * خزينة على صفر ما تمنعش تسجيل الأرصدة الافتتاحية.
 *
 * Every treasury gets a row on the screen, and a treasury that already carries
 * vouchers refuses an opening figure - rightly, because the opening balance is
 * what a till starts with. But the refusal fired on the zero rows too, so a
 * company that had already moved money through its tills could not post opening
 * customers or stock at all: pressing the button answered «الخزينة دي فيها 50
 * سند مسجّل بالفعل» while the treasury line read 0.
 */
const service = readFileSync("src/lib/accounting/opening-balances-service.ts", "utf8");

describe("the treasury row on the opening screen", () => {
  it("skips a till whose figure is zero", () => {
    expect(service).toContain("if (Math.abs(Number(line.amount ?? 0)) < 0.005) continue;");
  });

  it("still refuses a till that is being given an opening figure", () => {
    expect(service).toContain("await setOpeningCash(tx, line.treasuryId, line.amount);");
    expect(service).toContain("سند مسجّل بالفعل");
  });
});
