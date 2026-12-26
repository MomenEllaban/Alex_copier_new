import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * العميل المؤرشف مش بيظهر في أي قائمة اختيار.
 *
 * The contract form's picker offered «تيست 2 عميل القطاعي 3», a customer the
 * customers screen had archived: the screen sends archived=0 and the pickers sent
 * nothing, so every picker offered a deleted customer for a new document. A
 * deleted record must never be selectable again.
 */
const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

const PICKERS = [
  "src/app/(dashboard)/contracts/page.tsx",
  "src/app/(dashboard)/sales/page.tsx",
  "src/app/(dashboard)/settlements/page.tsx",
  "src/app/(dashboard)/machines/page.tsx",
  "src/app/(dashboard)/service-requests/page.tsx",
  "src/app/(dashboard)/treasury/page.tsx",
  "src/components/treasury/TreasuryVoucherWorkspace.tsx",
];

/** Every customer list request in a file, whether its URL is inline or built. */
function customerListRequests(source: string): string[] {
  const requests: string[] = [];
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].includes("/api/customers?")) continue;
    // The parameters are either in the URL itself or built just above it.
    const window = lines.slice(Math.max(0, index - 4), index + 1).join("\n");
    requests.push(window);
  }
  return requests;
}

describe("every customer picker asks for the living customers", () => {
  it.each(PICKERS)("%s sends archived=0 with every customer list request", (file) => {
    const requests = customerListRequests(read(file));
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request, `${file} asks for customers without archived=0`).toMatch(/archived=0|archived: "0"/);
    }
  });

  it("none of them still builds the picker query without it", () => {
    for (const file of PICKERS) {
      expect(read(file), file).not.toContain('new URLSearchParams({ fields: "id,name", limit: "50" });');
    }
  });
});
