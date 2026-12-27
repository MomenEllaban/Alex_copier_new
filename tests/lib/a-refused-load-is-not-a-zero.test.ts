import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = (path: string) => readFileSync(path, "utf8");

/**
 * A refused load is not an empty list, and it is never a zero.
 *
 * The supplier balances screen fetches the suppliers and prints three money
 * figures above them. It read `Array.isArray(data) ? data : []`, so a 401, a
 * 403 or a 500 became an empty array and the screen printed «0 ج.م» on the
 * payable card — telling an accountant that no supplier is owed anything when
 * the screen had not read a single supplier. Every figure on the strip now
 * says nothing rather than zero, and the table says why.
 */
describe("a refused load never reads as zero", () => {
  const file = "src/app/(dashboard)/suppliers/balances/page.tsx";
  const source = page(file);

  it("checks the response before trusting its body", () => {
    expect(source).toContain("if (!supRes.ok)");
    expect(source).toContain("setLoadError(apiErrorMessage(failure, t, \"common.loadFailed\"");
    // A body that is not a list is a failure, not an empty list.
    expect(source).toContain("if (!Array.isArray(supData))");
  });

  it("keeps a refusal on the screen instead of a faded toast", () => {
    expect(source).toContain("<ListErrorState");
    expect(source).toContain('import { ListErrorState } from "@/components/ListSkeleton";');
  });

  it("prints no figure the load did not produce", () => {
    const figures = [
      'formatNumberAr(stats.totalDue)',
      'formatNumberAr(stats.totalPurchases)',
      'stats.ordersCount} <span',
    ];
    for (const figure of figures) {
      const line = source.split("\n").find((l) => l.includes(figure));
      expect(line, `${file} has no line for ${figure}`).toBeTruthy();
      expect(line, `${figure} is printed without asking whether the load succeeded`).toContain("loadError ?");
    }
    // The three captions carry a count as well, and a count is a figure too.
    expect(source.split('loadError ? "—"').length - 1).toBeGreaterThanOrEqual(6);
  });

  it("the customers screen already answers this way, so the two agree", () => {
    expect(page("src/app/(dashboard)/customers/page.tsx")).toContain("if (!customersRes.ok)");
  });
});
