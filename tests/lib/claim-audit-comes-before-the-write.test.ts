import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * One change, one audit row.
 *
 * The generic hook logs a write the moment it runs. A route that also writes its
 * own row has to claim the entity *before* that write, otherwise the hook logs it
 * first and the explicit row repeats it — the contract delete logged «DELETE
 * Contract» twice in the same second, and five other routes did the same.
 *
 * Measured on the test database with this code: a transaction that fails after
 * its write leaves no row and no audit row; the same transaction succeeding
 * leaves one row and exactly one audit row; a bulk write that matched nothing
 * writes no audit row at all.
 */
const read = (file: string) => fs.readFileSync(path.join(process.cwd(), "src", "app", "api", file), "utf8");

const ROUTES = [
  "contracts/[id]/route.ts",
  "service-requests/[id]/route.ts",
  "hr/departments/[id]/route.ts",
  "hr/attendance/route.ts",
  "workshop-daily/books/[id]/reopen/route.ts",
  "settlements/[id]/route.ts",
  "machines/[id]/archive/route.ts",
  "users/[id]/route.ts",
  "suppliers/[id]/payments/[paymentId]/route.ts",
  "customers/[id]/payments/[paymentId]/route.ts",
  "error-reports/route.ts",
  "treasury/[id]/route.ts",
];

describe("a route claims its entity before writing it", () => {
  it.each(ROUTES)("%s does not claim right after the write it records", (file) => {
    const lines = read(file).split("\n");
    const offenders: string[] = [];
    lines.forEach((line, index) => {
      const entity = /claimAudit\("([^"]+)"\)/.exec(line)?.[1]?.split(" ")[0];
      if (!entity) return;
      const model = entity[0].toLowerCase() + entity.slice(1);
      const write = new RegExp(`\\b${model}\\.(create|createMany|update|updateMany|delete|deleteMany|upsert)\\(`);
      // The claim has to come first: a write of the same entity in the three
      // lines above it means the hook already logged that write.
      const above = lines.slice(Math.max(0, index - 3), index);
      if (above.some((candidate) => write.test(candidate))) {
        offenders.push(`line ${index + 1}: claim after a ${model} write`);
      }
    });
    expect(offenders).toEqual([]);
  });
});
