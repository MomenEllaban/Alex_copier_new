import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * المهندس الجديد بيقول حسابه هيوصل لإيه — وكلمة المرور ما بتظهرش.
 *
 * A new engineer can bring a login account, and a login is a permission. The window
 * says which account it creates, the role it gets, and what that role's screens are
 * — read from the ENGINEER role's own rows. The password never appears in the
 * preview in any form: not masked, not partial, not its last characters.
 */
const preview = readFileSync("src/lib/engineers/preview-create-engineer.ts", "utf8");
const route = readFileSync("src/app/api/engineers/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/engineers/page.tsx", "utf8");

describe("adding an engineer with a login", () => {
  it("asks the server before the engineer and the account exist", () => {
    // The flag is taken out of the body before the column guard: left inside it,
    // the guard refused every preview and no engineer could be added at all.
    expect(route).toContain("preview, ...data");
    expect(route).toContain("if (preview === true) {");
    expect(route).toContain("previewCreateEngineer");
    expect(page).toContain("preview: true");
    expect(page).toContain("setEngineerPreview");
  });

  it("names the account and the role it gets", () => {
    expect(preview).toContain('key: "ENGINEER"');
    expect(preview).toContain("حساب الدخول");
    expect(preview).toContain("بدور");
  });

  it("says what that role can reach, from its own permissions", () => {
    expect(preview).toContain("rolePage.findMany");
    expect(preview).toContain("الحساب هيوصل لإيه");
    expect(preview).toContain("مصفوفة الصلاحيات");
  });

  it("never shows the password, in any form", () => {
    expect(preview).toContain("مش بتظهر في المعاينة");
    expect(preview).not.toContain("displayPassword");
    expect(preview).not.toContain("accountPassword");
    // The route hands the preview a mode, never the password itself.
    expect(route).toContain('mode: createAccount ? "new" : linkUserId ? "link" : "none"');
  });
});
