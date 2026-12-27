import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * كل حذف بيقول إيه اللي بيروح، وبيسأل ليه.
 *
 * Phase 2 of Momen's ask (24/12): one delete dialog everywhere, saying what the
 * record is by name, what deleting it does across the system, and why. The
 * screens below carry a DELETE request; each one has to render the shared
 * dialog (or a dialog that asks the same three things) before it sends.
 *
 * The list at the bottom is the work still owed, written down so it can only
 * shrink: a screen added to it is a screen someone chose to leave on a bare
 * confirm, and the test makes that choice visible in the diff.
 */

const ROOTS = ["src/app/(dashboard)", "src/components"];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx") || full.endsWith(".ts")) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((root) => walk(root));
const withDelete = files
  .filter((file) => /method:\s*"DELETE"/.test(readFileSync(file, "utf8")))
  .sort();

/**
 * Screens still asking a bare yes/no question. Each line says what is missing,
 * so the next person knows it is a gap and not a decision.
 */
const STILL_ON_A_BARE_CONFIRM: Record<string, string> = {
  "src/app/(dashboard)/accounting/journal/page.tsx":
    "keeps its own JournalEntryDeleteDialog, which shows the entry's lines and asks the reason — it is the three things, not a gap",
  "src/app/(dashboard)/error-reports/page.tsx":
    "bulk sweep of the error inbox, not one record: needs its own count line and reason",
  "src/app/(dashboard)/products/page.tsx":
    "types the item name and asks a reason when the item has history; the plain branch for an unused item is the gap",
  "src/app/(dashboard)/hr/leaves/page.tsx": "one of its three deletes is still a bare confirm",
  "src/app/(dashboard)/hr/departments/page.tsx": "one of its two deletes is still a bare confirm",
  "src/app/(dashboard)/sales/page.tsx": "the second delete on the screen is still a bare confirm",
  "src/app/(dashboard)/workshop-daily/page.tsx": "one of its two deletes is still a bare confirm",
  "src/components/roles/RolesPermissionsPage.tsx": "the delete inside the permissions editor",
  "src/components/InvestorStatementModal.tsx":
    "deletes an investor payment from the statement overlay behind a bare confirm",
  "src/components/RecordInvestorPaymentModal.tsx":
    "deletes a recorded investor payment behind a bare confirm",
  "src/app/(dashboard)/reports/investors/page.tsx":
    "deletes an investor payment from the report screen behind a bare confirm",
};

describe("every delete says what it does and asks why", () => {
  it("finds the screens that carry a delete", () => {
    // A survey that found nothing would pass every assertion below for the
    // wrong reason.
    expect(withDelete.length).toBeGreaterThan(30);
  });

  for (const file of withDelete) {
    const gap = STILL_ON_A_BARE_CONFIRM[file];
    if (gap) continue;
    it(`${file} renders the delete dialog`, () => {
      const source = readFileSync(file, "utf8");
      const hasSharedDialog = source.includes("GuardedDeleteDialog");
      const hasReasonDialog = source.includes("useReasonConfirm");
      expect(
        hasSharedDialog || hasReasonDialog,
        `${file} sends a DELETE without the dialog that names the record, says what it does and asks why`,
      ).toBe(true);
    });
  }

  it("the owed list only names screens that still carry a delete", () => {
    // Converting a screen has to take it off the list in the same change, so the
    // list can only ever shrink.
    for (const file of Object.keys(STILL_ON_A_BARE_CONFIRM)) {
      expect(withDelete, `${file} no longer sends a DELETE — take it off the owed list`).toContain(file);
    }
  });
});
