import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * الأرشفة مش حذف.
 *
 * Phase 4 of Momen's ask (24/12): the screen has to make the difference obvious,
 * so nobody archives thinking they deleted or deletes thinking they archived.
 * Both actions can sit side by side on the same row, so they have to look
 * different: the archive button carries the archive icon and says «أرشفة» /
 * «استرجاع», the delete button carries the bin and says «حذف».
 *
 * A screen that offers both with the same icon, or that labels one of them with
 * the other's word, fails here by name.
 */

const ROOTS = ["src/app/(dashboard)", "src/components"];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

const files = ROOTS.flatMap((root) => walk(root));
const withArchive = files.filter((file) => {
  const source = readFileSync(file, "utf8");
  return /handleArchive|handleToggleArchive|setArchived|archiveCompany|archiveWarehouse/.test(source);
});
const withDelete = files.filter((file) => /method:\s*"DELETE"/.test(readFileSync(file, "utf8")));

describe("archive is not delete", () => {
  it("finds the screens that archive", () => {
    expect(withArchive.length).toBeGreaterThan(0);
  });

  for (const file of withArchive) {
    it(`${file} names the archive action as an archive`, () => {
      const source = readFileSync(file, "utf8");
      // The word the reader sees: «أرشفة» / «استرجاع», never «حذف».
      expect(
        /ui\.archive_2|ui\.archive\b|common\.archive|ui\.unarchive|ui\.restore\b|ui\.restoreThe/.test(source),
        `${file} archives without naming it «أرشفة» — the reader cannot tell it from a delete`,
      ).toBe(true);
    });
  }

  for (const file of withArchive.filter((entry) => withDelete.includes(entry))) {
    it(`${file} gives archive and delete different icons`, () => {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} offers archive and delete but never imports the archive icon`).toContain("Archive");
      expect(source, `${file} offers archive and delete but never imports the bin icon`).toContain("Trash2");
      // The two must not share the same icon component.
      const archiveButtons = source.split("\n").filter((line) => /Archive(?!Restore)/.test(line) && /size=/.test(line));
      const deleteButtons = source.split("\n").filter((line) => /Trash2/.test(line) && /size=/.test(line));
      for (const archiveLine of archiveButtons) {
        expect(
          archiveLine.includes("Trash2"),
          `${file} draws the archive action with the bin icon: ${archiveLine.trim().slice(0, 80)}`,
        ).toBe(false);
      }
      for (const deleteLine of deleteButtons) {
        expect(
          deleteLine.includes("<Archive"),
          `${file} draws the delete action with the archive icon: ${deleteLine.trim().slice(0, 80)}`,
        ).toBe(false);
      }
    });
  }
});
