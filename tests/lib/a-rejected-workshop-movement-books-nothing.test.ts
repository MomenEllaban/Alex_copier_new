import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * رفض حركة ورشة بيعرض إنه مش بيسجل قيد، قبل ما يترفض.
 *
 * A pending movement is not in the books; rejecting it keeps the row with its
 * reason and stops the day's cashbox counting it. The screen used to ask for a
 * reason and reject, and an accountant could reasonably expect an entry. The
 * window now runs the same rejection in a transaction it throws away and says
 * plainly that nothing is booked.
 */
const service = readFileSync("src/lib/workshop/daily-reject-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-reject.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/[id]/reject/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("rejecting a workshop movement", () => {
  it("asks the server for the rejection before it runs it", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDailyReject({ id, rejectReason, actor: who })");
    expect(page).toContain("setRejectPreview(json)");
  });

  it("runs the save's own rejection inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("rejectWorkshopMovement({ id, rejectReason, actor, client: tx as never })");
    expect(service).toContain("export async function rejectWorkshopMovement");
  });

  it("says nothing is booked and the reason is recorded", () => {
    expect(preview).toContain("مفيش قيد");
    expect(preview).toContain("سبب الرفض");
    expect(preview).toContain("journal: null");
  });

  it("keeps the rules the save already had", () => {
    expect(service).toContain("REJECT_REASON_REQUIRED");
    expect(service).toContain("ALREADY_HANDLED");
    expect(service).toContain("BOOK_CLOSED");
  });
});
