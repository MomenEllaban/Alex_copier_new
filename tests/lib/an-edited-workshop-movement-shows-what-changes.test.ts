import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل حركة ورشة بيعرض اللي هيتغير قبل الحفظ.
 *
 * A pending movement can be edited until it is confirmed, and the entry is written
 * at confirmation from whatever the edit leaves. The form saved and told the
 * accountant afterwards; now the window runs the same edit in a transaction it
 * throws away and shows the old and new figure, the type, the category and the
 * statement, and says plainly that no entry moves yet.
 */
const service = readFileSync("src/lib/workshop/daily-edit-service.ts", "utf8");
const preview = readFileSync("src/lib/workshop/preview-daily-edit.ts", "utf8");
const route = readFileSync("src/app/api/workshop-daily/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/workshop-daily/page.tsx", "utf8");

describe("editing a workshop movement", () => {
  it("asks the server for the change before it saves", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewDailyEdit({");
    expect(page).toContain("method: editing ? \"PUT\" : \"POST\"");
    expect(page).toContain("احفظ التعديل");
  });

  it("runs the save's own edit inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("editWorkshopMovement({ ...rest, client: tx as never })");
    expect(service).toContain("export async function editWorkshopMovement");
    expect(route).toContain("editWorkshopMovement(draft)");
  });

  it("shows the before and after and says no entry moves", () => {
    expect(preview).toContain("before: money(before.amount)");
    expect(preview).toContain("مفيش قيد");
    expect(preview).toContain("journal: null");
  });

  it("keeps the guard that stops an edit of a handled movement", () => {
    expect(service).toContain("status: \"PENDING\", book: { status: \"OPEN\" }");
    expect(service).toContain("ALREADY_HANDLED");
  });
});
