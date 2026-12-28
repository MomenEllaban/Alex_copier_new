import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * إلغاء حركة ورشة بيعرض سطر الإلغاء والقيد المعكوس قبل ما يتسجل.
 *
 * Cancelling a confirmed movement adds a second row of the opposite direction and
 * reverses the entry — nothing is deleted, and the expense the confirmation made
 * goes with it. The screen asked for a reason and cancelled; now the window runs
 * the same cancellation in a transaction it throws away and shows the row and the
 * entry it writes.
 */
const service = readFileSync("src/lib/workshop/daily-reverse-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-reverse.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/[id]/reverse/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("cancelling a workshop movement", () => {
  it("asks the server for the cancellation before it runs it", () => {
    expect(route).toContain('action === "preview"');
    expect(route).toContain("previewDailyReverse({ id, reason, actor: who })");
    expect(page).toContain('action: "preview" }');
    expect(page).toContain("setReversePreview(json)");
  });

  it("runs the save's own cancellation inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("reverseWorkshopMovement({ id, reason, actor, client: tx as never })");
    expect(service).toContain("export async function reverseWorkshopMovement");
    expect(route).toContain("reverseWorkshopMovement({ id, reason, actor: who })");
  });

  it("says the original row stays and the expense goes with it", () => {
    expect(preview).toContain("مش بتتمسح");
    expect(preview).toContain("سطر المصروف بيتشال");
    expect(preview).toContain("WORKSHOP_JE_REVERSAL");
  });

  it("keeps the rules the save already had", () => {
    expect(service).toContain("ALREADY_REVERSED");
    expect(service).toContain("NOT_CONFIRMED");
    expect(service).toContain("BOOK_CLOSED");
  });
});
