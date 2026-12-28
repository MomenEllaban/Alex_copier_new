import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * إضافة حركة ورشة بتعرض اليوم اللي هتتسجل فيه قبل الحفظ.
 *
 * A new movement starts pending — no entry, no expense — and a backdated one may
 * reopen a day that was already closed and handed over. The form saved straight
 * away and told the accountant afterwards. Now the window runs the same save in a
 * transaction it throws away and shows the day, its state, and whether that day
 * has to be reopened.
 */
const service = readFileSync("src/lib/workshop/daily-create-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-create.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("adding a workshop movement", () => {
  it("asks the server for the day before it saves", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDailyCreate(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setCreatePreview(json)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createWorkshopMovement({ ...input, client: tx as never })");
    expect(service).toContain("export async function createWorkshopMovement");
    expect(route).toContain("createWorkshopMovement(draft)");
  });

  it("says the movement is pending and may reopen a closed day", () => {
    expect(preview).toContain("منتظرة التأكيد");
    expect(preview).toContain("اليوم كان مقفول");
    expect(preview).toContain("لسه ما اتأثرتش");
  });

  it("keeps the validation in the route, where the form's messages come from", () => {
    expect(route).toContain("REVENUE_TYPE_REQUIRED");
    expect(route).toContain("CASH_COLLECTION_CUSTOMER_REQUIRED");
    expect(route).toContain("FUTURE_DATE_NOT_ALLOWED");
  });
});
