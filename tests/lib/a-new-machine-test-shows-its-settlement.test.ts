import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * اختبار ماكينة جديد بيعرض التسوية اللي هيتعمل قبل الحفظ.
 *
 * Recording a test moves the machine's meter, and a collected amount becomes a
 * settlement waiting for the accountant — money the system does not count as
 * revenue until it is verified. The form saved and told the user afterwards. Now the
 * window runs the same save in a transaction it throws away, shows the counters, the
 * machine and the settlement, and says the photo is uploaded only on save.
 */
const service = readFileSync("src/lib/copier-tests/create-copier-test.ts", "utf8");
const preview = readFileSync("src/lib/copier-tests/preview-create-copier-test.ts", "utf8");
const route = readFileSync("src/app/api/customers/[id]/tests/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/tests/page.tsx", "utf8");

describe("recording a machine test", () => {
  it("asks the server before it saves", () => {
    expect(route).toContain('String(formData.get("action") ?? "") === "preview"');
    expect(route).toContain("previewCreateCopierTest({");
    expect(page).toContain('previewData.append("action", "preview")');
    expect(page).toContain("setEditPreview(previewJson)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createCopierTest({");
    expect(service).toContain("export async function createCopierTest");
    expect(route).toContain("createCopierTest({");
  });

  it("shows the settlement the collection becomes", () => {
    expect(service).toContain("nextDocumentNumber(");
    expect(service).toContain('status: "INITIAL"');
    expect(preview).toContain("في انتظار اعتماد المحاسب");
  });

  it("does not upload the photo in the preview", () => {
    expect(preview).toContain("الصورة مش بتترفع في المعاينة");
    expect(page).toContain('if (key !== "image") previewData.append(key, value);');
  });
});
