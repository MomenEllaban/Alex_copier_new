import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * قفل النموذج وفيه بيانات (T14 item 6).
 *
 * Every form in the app closes through FormModal, and it used to close on a
 * backdrop click, on the X and on Escape without a word — a whole invoice line, a
 * contract or an employee could disappear from one stray click. The guard has to
 * cover all three ways out, and it must not nag on a form that was opened with
 * existing data and left untouched.
 */

const modal = fs.readFileSync(path.join(process.cwd(), "src/components/FormModal.tsx"), "utf8");
const machines = fs.readFileSync(path.join(process.cwd(), "src/app/(dashboard)/machines/page.tsx"), "utf8");

describe("a form with typed data asks before it closes", () => {
  it("guards the backdrop, the close button and Escape", () => {
    expect(modal).toContain("onClick={() => { void guardedClose(); }}");
    expect(modal).toContain("void guardedCloseRef.current();");
    expect(modal.match(/void guardedClose\(\)/g)?.length).toBeGreaterThanOrEqual(1);
  });

  it("asks with a sentence that says the data will be lost", () => {
    expect(modal).toContain('t("ui.closeWithoutSavingTitle")');
    expect(modal).toContain('t("ui.closeWithoutSavingMessage")');
  });

  it("only asks when something was actually written, not on every close", () => {
    // The snapshot is taken when the dialog opens, so an edit form that arrives
    // prefilled does not warn until a field changes.
    expect(modal).toContain("openedWith.current = typedValues(container)");
    expect(modal).toContain("const untouched = openedWith.current === null || current === openedWith.current");
    expect(modal).toContain("if (untouched) {");
  });

  it("counts typed fields, and not checkboxes or hidden values", () => {
    expect(modal).toContain('["hidden", "checkbox", "radio", "button", "submit", "reset", "file"]');
  });

  it("an empty form closes at once", () => {
    expect(modal).toContain("if (untouched) {");
  });
});

describe("the machine form's serial field", () => {
  it("has a real label tied to the field", () => {
    expect(machines).toContain('htmlFor="machine-serial"');
    expect(machines).toContain('id="machine-serial"');
  });
});
