import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تأكيد حركة الورشة بيعرض القيد والمصروف قبل ما يتسجل.
 *
 * A pending workshop movement books nothing: confirming it posts revenue on 4101
 * or expense on 5102 and, for an outgoing movement, creates the expense row the
 * expenses screen shows. The screen used to ask one yes/no question whose words
 * the accountant had to trust. Now the window runs the same confirmation inside a
 * transaction it throws away and shows the entry line by line.
 */
const service = readFileSync("src/lib/workshop/daily-confirm-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-confirm.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/[id]/confirm/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("confirming a workshop movement", () => {
  it("asks the server for the entry before it confirms", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDailyConfirm({ id, actor: who })");
    expect(page).toContain('body: JSON.stringify({ action: "preview" })');
    expect(page).toContain("setConfirmPreview(json)");
  });

  it("runs the save's own confirmation inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("confirmWorkshopMovement({ id, actor, client: tx as never })");
    expect(service).toContain("export async function confirmWorkshopMovement");
    expect(route).toContain("confirmWorkshopMovement({ id, actor: who })");
  });

  it("shows the entry, the expense and the workshop cashbox", () => {
    expect(preview).toContain("WORKSHOP_REVENUE_CODE");
    expect(preview).toContain("WORKSHOP_EXPENSE_CODE");
    expect(preview).toContain("خزنة الورشة");
    expect(preview).toContain("مصروف في شاشة المصروفات");
  });

  it("keeps the claim and the refusals the save already had", () => {
    expect(service).toContain("claimed.count !== 1");
    expect(service).toContain("ALREADY_HANDLED");
    expect(service).toContain("BOOK_CLOSED");
  });

  it("the button opens the window instead of a yes/no question", () => {
    expect(page).toContain("confirmLabel={locale === \"en\" ? \"Confirm the movement\" : \"أكّد الحركة\"}");
    expect(page).toContain("void handleConfirm(target, true)");
  });
});
