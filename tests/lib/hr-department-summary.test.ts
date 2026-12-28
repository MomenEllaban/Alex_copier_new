import { describe, expect, it } from "vitest";
import { dedupeJobTitles, summarizeDepartmentEmployeeCounts } from "@/lib/hr-department-summary";

describe("HR department summaries", () => {
  it("counts employees with no department so the total reconciles", () => {
    expect(summarizeDepartmentEmployeeCounts([10, 5], 2)).toEqual({ assigned: 15, unassigned: 2, total: 17 });
  });

  it("keeps one row for repeated job title names", () => {
    const titles = [
      { id: "jt1", title: "Technician", code: "TECH", _count: { Employees: 3 } },
      { id: "jt2", title: " technician ", code: "TECH-2", _count: { Employees: 4 } },
      { id: "jt3", title: "Accountant", code: "ACC", _count: { Employees: 1 } },
    ];
    const result = dedupeJobTitles(titles);
    expect(result.map((title) => title.id)).toEqual(["jt1", "jt3"]);
    expect(result[0]._count?.Employees).toBe(7);
  });

  /**
   * نفس الاسم في أكتر من شركة: السطر اللي بيفضل لازم يكون واحد مهما كان ترتيب
   * اللي جاي من الداتابيز. قبل كده كان أول سطر بيوصل هو اللي بيفضل، والـSQL
   * بيرجع الأسماء المتساوية بأي ترتيب، فقراءتين ورا بعض أدّوا كود وقسم
   * مختلفين لنفس المسمى.
   */
  it("keeps the same row whichever order the rows arrive in", () => {
    const rows = [
      { id: "jt-c", title: "محاسب", code: "ACC-001", companyId: "company3", _count: { Employees: 1 } },
      { id: "jt-a", title: "محاسب", code: "ACC-001", companyId: "company1", _count: { Employees: 2 } },
      { id: "jt-b", title: "محاسب", code: "ACC-001", companyId: "company2", _count: { Employees: 4 } },
    ];
    const first = dedupeJobTitles(rows);
    const second = dedupeJobTitles([...rows].reverse());
    const third = dedupeJobTitles([rows[1], rows[0], rows[2]]);
    expect(first.map((r) => r.id)).toEqual(["jt-a"]);
    expect(second.map((r) => r.id)).toEqual(["jt-a"]);
    expect(third.map((r) => r.id)).toEqual(["jt-a"]);
    // The count still adds up across the rows that collapsed.
    expect(first[0]._count?.Employees).toBe(7);
    expect(first[0].rowsCollapsed).toBe(3);
    // And the row says which company it belongs to, instead of picking silently.
    expect(first[0].companyId).toBe("company1");
  });
});
