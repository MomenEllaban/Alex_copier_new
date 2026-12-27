import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { archivedWhere } from "@/lib/list-archived";

/**
 * «المؤرشفة فقط» لازم يرجّع المؤرشفة، و«الكل» لازم يشملها.
 *
 * The three list values are read in one place now. Before, each route wrote the
 * three-way choice itself, and a route that got it wrong answered the same rows
 * for every value: the reader picks the archived tab and gets the living list,
 * with nothing on screen to say the filter never applied.
 */
describe("the archived switch", () => {
  it("0 is the living rows", () => {
    expect(archivedWhere("0")).toEqual({ isActive: true });
  });

  it("1 is the archived rows", () => {
    expect(archivedWhere("1")).toEqual({ isActive: false });
  });

  it("all is both, which is no clause at all", () => {
    expect(archivedWhere("all")).toBeNull();
    expect(archivedWhere("")).toBeNull();
    expect(archivedWhere(null)).toBeNull();
    expect(archivedWhere(undefined)).toBeNull();
  });

  it("the older spellings still mean what they meant", () => {
    expect(archivedWhere("only")).toEqual({ isActive: false });
    expect(archivedWhere("archived")).toEqual({ isActive: false });
    expect(archivedWhere("true")).toEqual({ isActive: false });
    expect(archivedWhere("active")).toEqual({ isActive: true });
    expect(archivedWhere("false")).toEqual({ isActive: true });
    expect(archivedWhere(" 1 ")).toEqual({ isActive: false });
    expect(archivedWhere("1")).toEqual({ isActive: false });
    expect(archivedWhere("1 ")).toEqual({ isActive: false });
    expect(archivedWhere("TRUE")).toEqual({ isActive: false });
  });

  it("every list that offers the switch reads it from here", () => {
    // A list that hand-rolls the choice again is a list that can drift.
    for (const file of [
      "src/app/api/customers/route.ts",
      "src/app/api/suppliers/route.ts",
      "src/app/api/users/route.ts",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} does not read the archived switch from the shared helper`).toContain("archivedWhere(");
    }
  });

  it("products keeps its own switch but still honours the value", () => {
    const source = readFileSync("src/app/api/products/route.ts", "utf8");
    // Products also counts the archived rows for its own badge, so it reads the
    // raw value; what it must not do is ignore it.
    expect(source).toContain('urlParams.get("archived")');
    expect(source).toContain("archivedParam");
  });
});
