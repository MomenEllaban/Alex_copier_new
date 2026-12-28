import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * تعديل اختبار ماكينة بيعرض العدادات والعداد اللي بيتحرك على الماكينة.
 *
 * A test's counters are the machine's own meter: editing them moves the machine
 * card with it, and a collected amount rides on the test. The form saved and told
 * the user afterwards; now the window runs the same save in a transaction it throws
 * away and shows the counters, the machine and the money.
 */
const service = readFileSync("src/lib/copier-tests/update-copier-test.ts", "utf8");
const preview = readFileSync("src/lib/copier-tests/preview-update-copier-test.ts", "utf8");
const route = readFileSync("src/app/api/tests/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/tests/page.tsx", "utf8");

describe("editing a machine test", () => {
  it("asks the server for the change before it saves", () => {
    expect(route).toContain('body?.action === "preview"');
    expect(route).toContain("previewUpdateCopierTest({");
    expect(page).toContain("setEditPreview(previewData)");
  });

  it("runs the save's own function inside a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("updateCopierTest({ ...rest, client: tx as never })");
    expect(service).toContain("export async function updateCopierTest");
    expect(route).toContain("updateCopierTest(draft)");
  });

  it("shows the counters and the machine meter", () => {
    expect(preview).toContain("عداد الأسود");
    expect(preview).toContain("عداد الماكينة");
    expect(service).toContain("syncMachineMeterFromTest");
  });

  it("says the edit is not a money entry", () => {
    expect(preview).toContain("مش بيسجل فلوس في الدفاتر");
  });
});

/**
 * حذف اختبار ماكينة بيمسح قراءة، مش فلوس — والكلام ده مكتوب قبل الضغط.
 */
describe("deleting a machine test", () => {
  it("says the money record stays", () => {
    const ar = JSON.parse(readFileSync("src/i18n/ar.json", "utf8"));
    expect(ar.copierTests.deleteConsequenceNoMoney).toContain("بتفضل في السجلات");
  });

  it("keeps the settlement the test created", () => {
    const route = readFileSync("src/app/api/tests/[id]/route.ts", "utf8");
    expect(route).not.toContain("settlement.delete");
  });
});
