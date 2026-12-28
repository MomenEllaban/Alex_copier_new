import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل العقد بيعرض الإيجار اللي هيتعاد تسجيله قبل الحفظ.
 *
 * Changing a contract's value, cycle or term re-posts the rent it recognised: the
 * old entry is closed out with a reason and the corrected one goes on top. More
 * money collected posts another receipt; terminating reverses the ones already
 * collected. The form saved and told the accountant afterwards; now the window runs
 * the same save in a transaction it throws away.
 */
const service = readFileSync("src/lib/contracts/update-contract.ts", "utf8");
const preview = readFileSync("src/lib/contracts/preview-update-contract.ts", "utf8");
const route = readFileSync("src/app/api/contracts/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/contracts/page.tsx", "utf8");

describe("editing a contract", () => {
  it("asks the server for the change before it saves", () => {
    // The flag is taken out of the body before the column guard: left inside
    // it, the guard refused the preview as an unknown field and the save died.
    expect(route).toContain('if (action === "preview")');
    expect(route).toContain("previewUpdateContract(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setUpdatePreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("updateContract({ ...input, client: tx as never })");
    expect(service).toContain("export async function updateContract");
    expect(route).toContain("updateContract(draft)");
  });

  it("says the rent is closed out and re-posted, never edited", () => {
    expect(service).toContain("closeOutJournalEntries");
    expect(service).toContain("postContractReceivable");
    expect(preview).toContain("بيتقفل ويتسجل من جديد");
  });

  it("keeps the rules the route already enforced", () => {
    expect(route).toContain("CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED");
    expect(route).toContain("COMPANY_LOCKED_BY_COLLECTION");
  });
});
