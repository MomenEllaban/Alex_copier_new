import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تقفيل يوم الورشة بيعرض الفلوس اللي هتتسلّم وفي أنهي خزينة قبل الإقفال.
 *
 * Closing is the one workshop save that moves money: the cash left in the workshop
 * goes to a real treasury through a receipt voucher, with a transfer entry from
 * the workshop cash account to the company's cash account. The form closed the day
 * on the strength of a name typed in a box. Now the window runs the same close in a
 * transaction it throws away and shows the balance, the variance, the treasury and
 * the entry.
 */
const service = readFileSync("src/lib/workshop/daily-close-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-close.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/close/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("closing a workshop day", () => {
  it("asks the server for the handover before it closes", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDailyClose(draft)");
    expect(page).toContain("setClosePreview(json)");
    expect(page).toContain('action: "preview"');
  });

  it("runs the save's own close inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("closeWorkshopDay({ ...input, client: tx as never })");
    expect(service).toContain("export async function closeWorkshopDay");
    expect(route).toContain("closeWorkshopDay(draft)");
  });

  it("posts the receipt and the transfer, and says the voucher is not new revenue", () => {
    expect(service).toContain("postTreasuryTransaction");
    expect(service).toContain("postWorkshopHandoverEntry");
    expect(preview).toContain("مش إيراد جديد");
    expect(preview).toContain("WORKSHOP_CASH_CODE");
  });

  it("keeps the refusals: pending movements, a missing treasury, a variance with no reason", () => {
    expect(route).toContain("PENDING_EXIST");
    expect(route).toContain("VARIANCE_NOTE_REQUIRED");
    expect(service).toContain("HANDOVER_TREASURY_NOT_FOUND");
  });
});
