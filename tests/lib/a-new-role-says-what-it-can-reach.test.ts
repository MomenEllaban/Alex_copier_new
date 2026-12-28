import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الدور الجديد بيقول هو هيوصل لإيه، وبالأخص شاشات الفلوس.
 *
 * A role is a permission: the pages it can open and the actions it can take. A new
 * role copies them from a chosen role, and the screen asked nothing. The window
 * runs the same create and copy in a transaction it throws away, counts what the
 * role inherits, and names the screens where money moves — «زميل ليه نفس صلاحيات
 * المحاسب» should not be discovered after someone opens the treasury.
 */
const preview = readFileSync("src/lib/roles/preview-create-role.ts", "utf8");
const route = readFileSync("src/app/api/roles/route.ts", "utf8");
const list = readFileSync("src/components/roles/RolesList.tsx", "utf8");

describe("creating a role", () => {
  it("asks the server before the role exists", () => {
    expect(route).toContain("body.preview === true");
    expect(route).toContain("previewCreateRole");
    expect(list).toContain("preview: true");
    expect(list).toContain("setRolePreview");
  });

  it("runs the same create and copy in a transaction it throws away", () => {
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("db.role.create(");
    expect(preview).toContain("db.rolePage.createMany(");
  });

  it("counts the screens and actions it inherits", () => {
    expect(preview).toContain("شاشات هيشوفها");
    expect(preview).toContain("صلاحيات أفعال");
  });

  it("names the screens where money moves, out loud", () => {
    expect(preview).toContain("الخزينة");
    expect(preview).toContain("الرواتب");
    expect(preview).toContain("راجعها قبل ما تسنده لحد");
  });

  it("says so when the new role starts with nothing", () => {
    expect(preview).toContain("من غير نسخ — بيبدأ من غير أي صلاحية");
  });
});
