export interface DepartmentJobTitleRow {
  id: string;
  title: string;
  code?: string | null;
  companyId?: string | null;
  /** The company whose row this is, so a list without a company names it. */
  Company?: { id: string; name?: string | null; nameAr?: string | null } | null;
  /** How many rows the name collapsed from: one per company that has the title. */
  rowsCollapsed?: number;
  _count?: { Employees?: number };
}

export function summarizeDepartmentEmployeeCounts(
  departmentCounts: number[],
  noDepartmentCount: number,
): { assigned: number; unassigned: number; total: number } {
  const assigned = departmentCounts.reduce((sum, count) => sum + Math.max(0, Number(count) || 0), 0);
  const unassigned = Math.max(0, Number(noDepartmentCount) || 0);
  return { assigned, unassigned, total: assigned + unassigned };
}

export function dedupeJobTitles<T extends DepartmentJobTitleRow>(titles: T[]): T[] {
  // Repeated names (the same title in several companies) collapse to one row,
  // but their employee counts are added so the total still matches the
  // employees page.
  //
  // Which row survives is decided by id, not by the order the rows arrived in.
  // The query orders by title alone, and Postgres is free to return equal titles
  // in any order — so two reads of the same data kept a different company's row
  // and an accountant watched a code and a department appear and then vanish.
  // A list that changes between two reads is not a list anyone can trust.
  const byKey = new Map<string, T>();
  for (const job of titles) {
    const key = job.title.trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (!key) continue;
    const kept = byKey.get(key);
    if (!kept) {
      byKey.set(key, {
        ...job,
        _count: { ...job._count, Employees: job._count?.Employees ?? 0 },
        rowsCollapsed: 1,
      });
      continue;
    }
    // The row with the smallest id wins; the count is summed either way.
    const winner = job.id < kept.id ? job : kept;
    const other = job.id < kept.id ? kept : job;
    byKey.set(key, {
      ...winner,
      _count: {
        ...winner._count,
        Employees: (winner._count?.Employees ?? 0) + (other._count?.Employees ?? 0),
      },
      rowsCollapsed: (kept.rowsCollapsed ?? 1) + 1,
    });
  }
  return [...byKey.values()];
}
