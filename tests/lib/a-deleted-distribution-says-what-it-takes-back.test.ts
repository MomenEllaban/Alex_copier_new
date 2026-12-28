import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * حذف توزيعة أرباح بيقول بتشيل إيه وبتسيب إيه، وبياخد سبب.
 *
 * Removing one distribution takes owed money off the investor's statement. The
 * delete used a bare confirm: no reason, and nothing said about the treasury or
 * about a distribution he has already been paid from. It now uses the shared
 * dialog, sends the reason the route already reads, and says the refusal out loud
 * when the money has already gone out.
 */
const page = readFileSync("src/app/(dashboard)/investors/page.tsx", "utf8");
const route = readFileSync("src/app/api/investors/[id]/profits/[distId]/route.ts", "utf8");

describe("deleting a profit distribution", () => {
  it("uses the shared delete dialog and asks for a reason", () => {
    expect(page).toContain("profitDelete");
    expect(page).toContain('body: JSON.stringify({ reason })');
    expect(page).toContain("اكتب سبب حذف التوزيعة");
  });

  it("says what it does and what it leaves alone", () => {
    expect(page).toContain("رصيده المستحق بيقل بالمبلغ ده");
    expect(page).toContain("الخزينة ما بتتأثرش");
    expect(page).toContain("دورة التوزيع بتتشال معاها");
  });

  it("says it is refused when the investor was already paid from it", () => {
    expect(page).toContain("لو المستثمر صرف من التوزيعة دي بالفعل");
    expect(route).toContain("PROFIT_ALREADY_PAID");
    expect(route).toContain("صرف منها بالفعل");
  });

  it("keeps the reason on the change log", () => {
    expect(route).toContain("setAuditReason");
  });
});
