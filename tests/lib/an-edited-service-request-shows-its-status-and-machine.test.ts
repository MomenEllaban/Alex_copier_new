import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل طلب خدمة بيعرض الحالة والجهاز والمهندس قبل الحفظ.
 *
 * An edit can move the status, assign an engineer, write the customer's rating, or
 * finish the last open request on a machine and put that machine back in the
 * warehouse. The screen saved all four silently. Now every edit asks the server
 * for the same save inside a transaction it throws away and shows what changes.
 */
const service = readFileSync("src/lib/service-requests/update-service-request.ts", "utf8");
const preview = readFileSync("src/lib/service-requests/preview-update-service-request.ts", "utf8");
const route = readFileSync("src/app/api/service-requests/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/service-requests/page.tsx", "utf8");

describe("editing a service request", () => {
  it("asks the server for the change before it saves", () => {
    expect(route).toContain('action === "preview"');
    expect(route).toContain("previewUpdateServiceRequest({");
    expect(page).toContain("const askBeforePut");
    expect(page).toContain('action: "preview"');
  });

  it("covers every edit the screen can make", () => {
    // status, assignment, rating and the text edit all go through the window.
    expect(page).toContain("() => void handleAssign(id, true)");
    expect(page).toContain("() => void handleStatus(id, status, note, engineerId, true)");
    expect(page).toContain("() => void handleRate(id, rating, true)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("updateServiceRequest({");
    expect(service).toContain("export async function updateServiceRequest");
    expect(route).toContain("updateServiceRequest(draft)");
  });

  it("shows the status, the engineer and the machine going back", () => {
    expect(preview).toContain("SERVICE_STATUS_WORD");
    expect(preview).toContain("رجع المخزن");
    expect(preview).toContain("تقييم العميل");
  });
});
