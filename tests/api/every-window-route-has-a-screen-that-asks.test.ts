import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * مسار عنده نافذة ومحدش بيسأله = نقطة حفظ بتعدي من غير ما تبان.
 *
 * Roles create had the preview branch on the route and no screen ever called it,
 * so the role was created straight through and the accountant saw nothing. This
 * walks every route with a preview branch and every screen, and fails when a
 * route's window has no caller.
 */
function walk(dir: string, match: (file: string) => boolean): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full, match));
    else if (match(full)) out.push(full);
  }
  return out;
}

const routeFiles = walk("src/app/api", (f) => f.endsWith("route.ts"));
const screens = walk("src/app/(dashboard)", (f) => f.endsWith(".tsx")).concat(
  walk("src/components", (f) => f.endsWith(".tsx")),
);

const screenSource = screens.map((file) => readFileSync(file, "utf8"));

const previewRoutes = routeFiles
  .filter((file) => {
    const source = readFileSync(file, "utf8");
    return source.includes("preview === true") || source.includes('action === "preview"');
  })
  .map((file) => {
    const rel = relative("src/app", file).replace(/\/route\.ts$/, "").replace(/^api\//, "");
    // Dynamic segments cannot be matched as literal text; they are skipped here
    // and covered by the route-level tests that name them.
    return { file, path: `/api/${rel}` };
  })
  .filter((route) => !route.path.includes("["));

describe("a route with a window", () => {
  it("has a screen that asks it before saving", () => {
    const orphaned = previewRoutes
      .filter((route) => !screenSource.some((source) => source.includes(route.path) && source.includes("preview")))
      .map((route) => `${route.path} (${route.file})`);

    expect(orphaned).toEqual([]);
  });
});
