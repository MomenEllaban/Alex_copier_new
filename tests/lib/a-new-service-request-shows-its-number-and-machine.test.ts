import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * طلب الخدمة بيعرض رقمه والجهاز اللي هيتحول لـ«تحت الصيانة» قبل الحفظ.
 *
 * A request takes the next sequential number at save time, and a machine still in
 * the warehouse moves to «تحت الصيانة» because an open request means it is being
 * worked on. The form saved and then told the user. Now the window runs the same
 * save in a transaction it throws away and shows the number, the company, the
 * engineer and the machine before the press.
 */
const service = readFileSync("src/lib/service-requests/create-service-request.ts", "utf8");
const preview = readFileSync("src/lib/service-requests/preview-create-service-request.ts", "utf8");
const route = readFileSync("src/app/api/service-requests/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/service-requests/page.tsx", "utf8");

describe("saving a service request", () => {
  it("asks the server for the number before it saves", () => {
    expect(route).toContain('action === "preview"');
    expect(route).toContain("previewCreateServiceRequest(draft)");
    expect(page).toContain('action: "preview"');
    expect(page).toContain("setCreatePreview(data)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createServiceRequest({ ...input, client: tx as never })");
    expect(service).toContain("export async function createServiceRequest");
    expect(route).toContain("createServiceRequest(draft)");
  });

  it("shows the number, the machine and the engineer", () => {
    expect(preview).toContain("رقم الطلب");
    expect(preview).toContain("تحت الصيانة");
    expect(preview).toContain("المهندس");
  });

  it("says a request is not money", () => {
    expect(preview).toContain("طلب الخدمة مش بيسجل فلوس");
  });
});
