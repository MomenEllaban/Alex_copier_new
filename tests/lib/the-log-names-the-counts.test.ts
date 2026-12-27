import { describe, expect, it } from "vitest";
import { fieldLabel } from "@/lib/audit-readability";

/**
 * أسماء حقول مسح بلاغات الأخطاء: «عدد المحذوف»، مش «الحذف العدد».
 *
 * Unmapped, the sweep's row read «الحذف العدد» and «المعرّف» twelve times — the
 * log named the count with two words in English order and listed ids it could
 * not resolve. These are the names it reads now.
 */
describe("the change log names the sweep's counts", () => {
  it("says how many went and how many stayed", () => {
    expect(fieldLabel("deletedCount", "ar")).toBe("عدد المحذوف");
    expect(fieldLabel("keptCount", "ar")).toBe("عدد الباقي");
    expect(fieldLabel("deletedRows", "ar")).toBe("السجلات المحذوفة");
    expect(fieldLabel("keptIds", "ar")).toBe("السجلات الباقية");
  });

  it("keeps them readable in English too", () => {
    expect(fieldLabel("deletedCount", "en")).toBe("Deleted");
    expect(fieldLabel("keptCount", "en")).toBe("Kept");
  });
});
