import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * النسبة لازم تحتفظ بعلامتها العشرية: «١٨٫٧٥٪» مش «١٨٧٥٪».
 *
 * The insurance hint read «تأمينات ١١٪ على الموظف و١٨٧٥٪ على الشركة»: converting
 * 18.75 to Arabic-Indic digits dropped the separator and glued the two halves, so
 * the company's share read as one thousand eight hundred and seventy-five per
 * cent. Every percentage in the Arabic copy is now checked for it.
 */
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩";

function percentages(value: string): string[] {
  const found: string[] = [];
  const pattern = new RegExp(`[${ARABIC_DIGITS}٫.,]+٪`, "g");
  for (const match of value.match(pattern) ?? []) found.push(match);
  return found;
}

function allStrings(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((item) => allStrings(item, out));
  else if (node && typeof node === "object") Object.values(node).forEach((item) => allStrings(item, out));
  return out;
}

describe("an Arabic percentage keeps its decimal point", () => {
  const strings = allStrings(JSON.parse(readFileSync("src/i18n/ar.json", "utf8")));

  it("no percentage is written as a glued run of digits", () => {
    const bad: string[] = [];
    for (const text of strings) {
      for (const pct of percentages(text)) {
        const digits = pct.replace("٪", "");
        const hasSeparator = /[٫.,]/.test(digits);
        const count = [...digits].filter((c) => ARABIC_DIGITS.includes(c)).length;
        // 100% is three digits and has no separator; four or more without one is
        // a number that lost its point.
        if (!hasSeparator && count > 3) bad.push(pct);
      }
    }
    expect(bad).toEqual([]);
  });

  it("the insurance hint names the company's share as 18.75", () => {
    const hit = strings.find((text) => text.includes("على الشركة") && text.includes("تأمينات"));
    expect(hit).toBeTruthy();
    expect(hit).toContain("١٨٫٧٥٪");
    expect(hit).not.toContain("١٨٧٥٪");
  });
});
