import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تصحيح سطر من الأرصدة الافتتاحية بيعرض القيد والفرق قبل ما يتسجل.
 *
 * A correction posts a small entry for the difference only; the original entry
 * is never edited. The screen used to take the new figure and the reason and
 * save straight away, so the accountant saw the difference and the entry after
 * the books already carried them. Now the window runs the same correction inside
 * a transaction it throws away.
 */
const preview = readFileSync("src/lib/accounting/preview-opening-adjust.ts", "utf8");
const service = readFileSync("src/lib/accounting/opening-adjust-service.ts", "utf8");
const route = readFileSync("src/app/api/opening-balances/adjust/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounts/opening-balances/page.tsx", "utf8");

describe("correcting an opening line", () => {
  it("asks the server for the correction before it records it", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewOpeningAdjust({");
    expect(page).toContain('action: "preview"');
    expect(page).toContain('setPreviewKind("adjust")');
    expect(page).toContain("void submitAdjust(true)");
    // The route guards the reason on both calls, so the preview carries it.
    expect(page).toContain("reason: adjustReason.trim(),");
  });

  it("runs the save's own correction inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("adjustOpeningBalance({");
    expect(preview).toContain("client: tx as never");
    expect(service).toContain("export async function adjustOpeningBalance");
    expect(route).toContain("adjustOpeningBalance({");
  });

  it("shows the difference, the original figure and the entry it writes", () => {
    expect(preview).toContain('label: "الفرق"');
    expect(preview).toContain("القيد الأصلي مش بيتعدّل");
    expect(preview).toContain("journal:");
  });

  it("keeps the one-line correction rules the screen already enforced", () => {
    expect(service).toContain("NO_DIFFERENCE");
    expect(service).toContain("STALE_BALANCE");
    expect(service).toContain("duplicateRequest");
  });
});
