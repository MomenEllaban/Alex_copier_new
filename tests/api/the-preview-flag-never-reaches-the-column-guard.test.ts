import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * علم النافذة (`preview`) لازم يتشال من الجسم قبل حارس الأعمدة.
 *
 * A create route names its writable columns and refuses anything else by name.
 * The window's own flag was left inside that object, so the guard refused the
 * preview itself — «الحقل «preview» غير معروف في هذا الطلب» — and because the
 * screen posts the preview first and stops on its error, the save never ran.
 * Found on machines and on engineers on the live preview: two saves that were
 * dead on the screen while their tests were green.
 */
function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...routeFiles(full));
    else if (entry === "route.ts") out.push(full);
  }
  return out;
}

const files = routeFiles("src/app/api");

describe("a preview request", () => {
  it("takes its flag out of the body before the column guard sees it", () => {
    const broken: string[] = [];

    for (const file of files) {
      const source = readFileSync(file, "utf8");
      if (!source.includes("rejectUnknownFields")) continue;

      // Which flag does this route's window use?
      const usesPreview = source.includes("preview === true");
      const usesAction = source.includes('action === "preview"');
      if (!usesPreview && !usesAction) continue;

      const takesPreviewOut = /const \{[^}]*\bpreview\b[^}]*\}\s*=\s*body/s.test(source);
      const takesActionOut = /const \{[^}]*\baction\b[^}]*\}\s*=\s*body/s.test(source);

      if (usesPreview && !takesPreviewOut) broken.push(`${file}: preview left in the guarded body`);
      if (usesAction && !takesActionOut) broken.push(`${file}: action left in the guarded body`);
    }

    expect(broken).toEqual([]);
  });

  it("still names both fixed routes, so the check cannot pass by finding nothing", () => {
    expect(files.some((f) => f.endsWith("api/machines/route.ts"))).toBe(true);
    expect(files.some((f) => f.endsWith("api/engineers/route.ts"))).toBe(true);
    expect(readFileSync("src/app/api/machines/route.ts", "utf8")).toContain("preview, ...data");
    expect(readFileSync("src/app/api/engineers/route.ts", "utf8")).toContain("preview, ...data");
    expect(readFileSync("src/app/api/contracts/route.ts", "utf8")).toContain('if (action === "preview")');
  });
});
