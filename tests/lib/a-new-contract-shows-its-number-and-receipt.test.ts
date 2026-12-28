import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * العقد الجديد بيعرض رقمه والإيجار اللي بيتسجل على العميل قبل الحفظ.
 *
 * Creating a contract takes the next number, binds its machines, recognises a
 * deferred rent on the customer, and posts a receipt into a treasury when money
 * was collected with it. The form saved and told the user afterwards. Now the
 * window runs the same save in a transaction it throws away and shows the number,
 * the value, the paid amount, the receivable and the machines.
 */
const service = readFileSync("src/lib/contracts/create-contract.ts", "utf8");
const preview = readFileSync("src/lib/contracts/preview-create-contract.ts", "utf8");
const route = readFileSync("src/app/api/contracts/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/contracts/page.tsx", "utf8");

describe("creating a contract", () => {
  it("asks the server for the contract before it saves", () => {
    // The flag is taken out of the body before the column guard: left inside
    // it, the guard refused the preview as an unknown field and the save died.
    expect(route).toContain('if (action === "preview")');
    expect(route).toContain("previewCreateContract(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setCreatePreview(data)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createContract({ ...input, client: tx as never })");
    expect(service).toContain("export async function createContract");
    expect(route).toContain("createContract(draft)");
  });

  it("shows the number, the rent and the receipt", () => {
    expect(preview).toContain("رقم العقد");
    expect(preview).toContain("مديونية العميل");
    expect(preview).toContain("بيتسجل سند استلام في الخزينة");
  });

  it("keeps the validation in the route, where the form's messages come from", () => {
    expect(route).toContain("PAID_AMOUNT_EXCEEDS_VALUE");
    expect(route).toContain("END_BEFORE_START");
    expect(route).toContain("MACHINE_COMPANY_MISMATCH");
  });
});
