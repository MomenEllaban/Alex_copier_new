import { describe, expect, it } from "vitest";
import { collectAllPages } from "@/lib/export-pages";

/**
 * The exports stopped silently at a hand-written page ceiling: 40 pages on the
 * shelf, 100 on three screens, 200 on three more. At 200 rows a page that is
 * 40,000 rows, and the file simply ended there — a short file that looks
 * complete, which is the one thing a spreadsheet must never be.
 *
 * These tests pin the two halves of the fix: the walk runs past the old ceilings
 * until the set is exhausted, and when it genuinely cannot finish it says so
 * instead of returning what it happened to have.
 */
const row = (n: number) => ({ id: String(n) });

describe("collectAllPages", () => {
  it("walks past the old 200-page ceiling instead of stopping there", async () => {
    const total = 260 * 200 + 7; // 52,007 rows: over the 40,000 the old cap allowed
    const fetchPage = async (page: number, size: number) => {
      const start = (page - 1) * size;
      const count = Math.max(0, Math.min(size, total - start));
      return { items: Array.from({ length: count }, (_, index) => row(start + index)), total };
    };
    const walk = await collectAllPages(fetchPage);
    expect(walk.complete).toBe(true);
    expect(walk.stoppedBecause).toBe("exhausted");
    expect(walk.rows.length).toBe(total);
    expect(walk.pages).toBe(261);
  });

  it("stops at an empty page even when the endpoint never says a total", async () => {
    const fetchPage = async (page: number) => ({
      items: page <= 3 ? Array.from({ length: 200 }, (_, index) => row(page * 200 + index)) : [],
    });
    const walk = await collectAllPages(fetchPage);
    expect(walk.complete).toBe(true);
    expect(walk.rows.length).toBe(600);
  });

  it("says the file is short when a page fails, and keeps what it has", async () => {
    const fetchPage = async (page: number) => {
      if (page === 3) throw new Error("the connection dropped");
      return { items: Array.from({ length: 200 }, (_, index) => row(page * 200 + index)), total: 1_000 };
    };
    const walk = await collectAllPages(fetchPage);
    expect(walk.complete).toBe(false);
    expect(walk.stoppedBecause).toBe("failed");
    expect(walk.failure).toContain("connection dropped");
    expect(walk.rows.length).toBe(400);
  });

  it("says the file is short when the endpoint answers with something that is not a list", async () => {
    const walk = await collectAllPages(async () => null);
    expect(walk.complete).toBe(false);
    expect(walk.stoppedBecause).toBe("failed");
    expect(walk.rows).toEqual([]);
  });

  it("stops at the ceiling and reports it rather than looping forever", async () => {
    // An endpoint that answers the same page for ever is the failure the ceiling
    // exists for: it must end, and the caller must be told it was cut.
    const fetchPage = async () => ({ items: [row(1)], total: 1_000_000 });
    const walk = await collectAllPages(fetchPage, { ceilingPages: 5 });
    expect(walk.complete).toBe(false);
    expect(walk.stoppedBecause).toBe("ceiling");
    expect(walk.pages).toBe(5);
  });
});
