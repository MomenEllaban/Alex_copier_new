import { readFileSync } from "node:fs";
import { globSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * معاينة بتتجاب من السيرفر وبتتنسي: الحالة بتتخزن ومافيش نافذة بتقراها.
 *
 * The treasury create window fetched its preview, stored it in state and never
 * rendered it, so the «إضافة» button answered a click with nothing at all — worse
 * than no preview, because the save was behind the second click that could not
 * happen. A screen that keeps a preview in state must hand that same state to the
 * card that shows it.
 */
const PAGES = globSync("src/app/**/page.tsx");

describe("every preview a screen fetches is a preview it shows", () => {
  it("finds the screens that keep one", () => {
    expect(PAGES.length).toBeGreaterThan(20);
  });

  it("renders each preview state it declares", () => {
    const offenders: string[] = [];
    for (const page of PAGES) {
      const source = readFileSync(page, "utf8");
      const declared = [...source.matchAll(/const \[(\w+), set\w+\] = useState<ImpactPreview \| null>/g)].map(
        (m) => m[1]
      );
      for (const name of declared) {
        // The state has to reach a card: `preview={name}` or `preview={name ?? …}`.
        const rendered = new RegExp(`preview=\\{${name}\\b`).test(source);
        if (!rendered) offenders.push(`${page}: ${name}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
