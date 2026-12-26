import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "fs";
import { join, relative } from "path";

/**
 * CODE-AUDIT 4.x — every API route answers its failures through `withApiErrors`.
 *
 * The wrapper is what gives a failure a stable code, a request id, an Arabic
 * message and a report in the owner's inbox. Eight routes had been written
 * without it (opening balances, the two previews, the two settings screens, the
 * change log), so a fault there reached the browser as a bare 500 with no
 * report. The list is discovered from the filesystem: a route added later
 * without the wrapper fails this test the moment it exists.
 *
 * NextAuth's own handler is the one exception: its signature is not ours to
 * wrap, and it must answer its own protocol shapes.
 */
const API_ROOT = join(process.cwd(), "src", "app", "api");

const NOT_OURS = new Set(["auth/[...nextauth]"]);

function routeFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...routeFiles(full));
    else if (entry.name === "route.ts") out.push(full);
  }
  return out;
}

describe("every API route goes through withApiErrors", () => {
  const files = routeFiles(API_ROOT).map((file) => ({
    id: relative(API_ROOT, file).replace(/\/route\.ts$/, ""),
    source: readFileSync(file, "utf8"),
  }));

  it("finds the routes", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("wraps every exported HTTP method", () => {
    const unwrapped = files
      .filter(({ id }) => !NOT_OURS.has(id))
      .filter(({ source }) => {
        const exported = source.match(/export (?:async function|const) (GET|POST|PUT|PATCH|DELETE)\b/g) ?? [];
        // A route may export a method directly only when the wrapper is applied
        // right there, which the second pattern below proves.
        const wrapped = source.match(/export const (GET|POST|PUT|PATCH|DELETE) = withApiErrors\(/g) ?? [];
        return exported.length === 0 || wrapped.length !== exported.length;
      })
      .map(({ id }) => id);
    expect(unwrapped.sort()).toEqual([]);
  });
});
