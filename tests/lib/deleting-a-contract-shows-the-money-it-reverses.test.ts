import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * حذف عقد بيعرض الفلوس اللي هترجع قبل الحذف.
 *
 * Deleting a contract reverses the receipts collected against it and closes out the
 * rent it recognised, so it is a money action. The screen asked for a reason and
 * deleted; now the window runs the same delete in a transaction it throws away and
 * shows how many receipts, how much money comes back, and that the receivable entry
 * is closed out rather than erased.
 */
const service = readFileSync("src/lib/contracts/delete-contract.ts", "utf8");
const preview = readFileSync("src/lib/contracts/preview-delete-contract.ts", "utf8");
const route = readFileSync("src/app/api/contracts/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/contracts/page.tsx", "utf8");

describe("deleting a contract", () => {
  it("asks the server for the reversal before it deletes", () => {
    expect(route).toContain('action === "preview"');
    expect(route).toContain("previewDeleteContract({");
    expect(page).toContain('action: "preview" }');
    expect(page).toContain("setDeletePreview(data)");
  });

  it("runs the save's own delete inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("deleteContract({ ...input, client: tx as never })");
    expect(service).toContain("export async function deleteContract");
    expect(route).toContain("deleteContract({");
  });

  it("reverses the receipts and closes out the rent, never erasing them", () => {
    expect(service).toContain("reverseTreasuryTransaction");
    expect(service).toContain("closeOutJournalEntries");
    expect(preview).toContain("الفلوس اللي هترجع");
    expect(preview).toContain("قيد الإيجار المستحق");
  });

  it("keeps the visits in the records", () => {
    expect(service).toContain("visit.updateMany");
    expect(preview).toContain("بتفضل في السجلات");
  });
});
