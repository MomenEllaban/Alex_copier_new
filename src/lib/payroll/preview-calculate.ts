import { previewInRollback } from "@/lib/preview";
import { calculatePayrollRun, parseOffCycleScope } from "@/lib/services/hr/payroll-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";
import { formatNumberAr } from "@/lib/format-number";

/**
 * What calculating a payroll sheet will do, before it does it.
 *
 * Calculating writes a whole sheet: a run for the month, one item per employee
 * and every component line behind them. Recalculating throws the old items away
 * first, and a sheet that was already approved drops back to draft with its
 * accrual link cleared. None of that is money moving, but all of it is work the
 * accountant would have to notice and undo.
 *
 * The numbers come from the same function the save runs, inside a transaction
 * this window throws away, so the totals shown are the totals that will be
 * written — not a second estimate.
 */
export async function previewCalculatePayrollRun(options: {
  companyId: string;
  month: number;
  year: number;
  actorId?: string;
  scope?: unknown;
}): Promise<ImpactPreview> {
  const { companyId, month, year, actorId, scope } = options;
  const parsed = parseOffCycleScope(scope);
  const scopeKey = parsed ? `${parsed.type}:${parsed.id}` : "MONTHLY";
  const monthLabel = `${month}/${year}`;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const period = await tx.payrollPeriod.findUnique({
      where: { companyId_month_year: { companyId, month, year } },
    });
    const existing = period
      ? await tx.payrollRun.findUnique({
          where: { companyId_periodId_scopeKey: { companyId, periodId: period.id, scopeKey } },
          select: {
            id: true,
            status: true,
            employeeCount: true,
            totalNet: true,
            journalEntryId: true,
            _count: { select: { Items: true } },
          },
        })
      : null;

    // Who the run would cover, and who it leaves out because another sheet for
    // the same month already paid them. Asked before the calculation so the
    // window can name them even when the calculation itself refuses.
    const otherRuns = await tx.payrollRun.findMany({
      where: { companyId, periodId: period?.id ?? "—", scopeKey: parsed ? "MONTHLY" : { not: "MONTHLY" } },
      select: { Items: { select: { employeeId: true } } },
    });
    const paidElsewhere = new Set(otherRuns.flatMap((r) => r.Items.map((i) => i.employeeId)));
    const activeInScope = await tx.employee.findMany({
      where: {
        companyId,
        status: "ACTIVE",
        ...(parsed?.type === "EMP" ? { id: parsed.id } : {}),
        ...(parsed?.type === "DEPT" ? { departmentId: parsed.id } : {}),
      },
      select: { id: true, fullName: true, fullNameAr: true },
    });
    const skipped = activeInScope.filter((e) => paidElsewhere.has(e.id));

    const run = await calculatePayrollRun({ companyId, month, year, actorId, scope, client: tx as never });
    if (!run) throw new Error("لم يتم احتساب الكشف");

    const items = run.Items ?? [];
    const money = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;
    const totalGross = money(run.totalGross);
    const totalDeductions = money(run.totalDeductions);
    const totalNet = money(run.totalNet);

    // The per-employee notes the calculation itself wrote (a deferred advance,
    // a month with no attendance) are the things the accountant has to see
    // before saving, not after.
    const notes = items
      .map((item) => {
        const name = item.Employee?.fullNameAr || item.Employee?.fullName || "";
        return item.notes ? `${name}: ${item.notes}` : null;
      })
      .filter((note): note is string => Boolean(note));

    const deferred = items.reduce((sum, item) => sum + money(item.advancesAmount), 0);

    const warnings: string[] = [];
    if (existing && existing.status !== "DRAFT") {
      warnings.push(
        existing.status === "APPROVED"
          ? `الكشف معتمد بالفعل — إعادة الاحتساب هترجّعه مسودة وتشيل ربط قيد الاستحقاق اللي اتعمل عند الاعتماد، وهتحتاج تعتمده تاني.`
          : `الكشف حالته ${existing.status} — إعادة الاحتساب هتستبدل بنوده.`,
      );
    }
    if (skipped.length > 0) {
      const names = skipped.map((e) => e.fullNameAr || e.fullName).slice(0, 3).join("، ");
      warnings.push(
        `${skipped.length} موظف مش هيدخل الكشف لأن كشف تاني لنفس الشهر صرفهم بالفعل${names ? ` (${names}${skipped.length > 3 ? " وغيرهم" : ""})` : ""}.`,
      );
    }
    warnings.push(...notes.slice(0, 8));
    if (notes.length > 8) warnings.push(`وفيه ${notes.length - 8} ملاحظة تانية على بنود الموظفين هتتسجل في الكشف.`);

    return {
      kind: parsed ? "احتساب كشف استثنائي" : "احتساب كشف رواتب شهري",
      reference: monthLabel,
      party: null,
      amounts: [
        { label: "إجمالي الرواتب والبدلات", value: totalGross },
        { label: "إجمالي الخصومات", value: totalDeductions },
        { label: "صافي المستحق للموظفين", value: totalNet, emphasis: true },
        { label: "عدد الموظفين في الكشف", value: items.length, format: "count" },
      ],
      effects: [
        {
          label: "كشف الشهر",
          before: existing ? `موجود · ${existing._count.Items} بند` : "لا يوجد",
          after: existing ? "إعادة احتساب — بنوده القديمة بتتستبدل" : "كشف جديد (مسودة)",
        },
        {
          label: "بنود الكشف",
          before: existing ? existing._count.Items : 0,
          after: items.length,
          format: "count",
        },
        {
          label: "صافي الكشف",
          before: existing ? money(existing.totalNet) : null,
          after: totalNet,
        },
        {
          label: "السلف المستقطعة",
          before: null,
          after: money(run.totalAdvances),
          note:
            deferred > 0
              ? `اترحّل ${formatNumberAr(deferred)} ج.م للشهر الجاي عشان الصافي ميبقاش سالب`
              : undefined,
        },
        { label: "أقساط القروض", before: null, after: money(run.totalLoanInstallments) },
        { label: "الجزاءات والغياب والتأخير", before: null, after: money(run.totalPenalties) + money(run.totalAbsenceDeductions) + money(run.totalLateDeductions) },
        { label: "الحوافز والمكافآت", before: null, after: money(run.totalBonuses) },
        { label: "تأمينات اجتماعية (حصة الموظف)", before: null, after: money(run.totalEmployeeInsurance) },
        { label: "ضريبة كسب العمل", before: null, after: money(run.totalTax) },
        {
          label: "القيد المحاسبي والخزينة",
          before: "لا يوجد",
          after: "لا يوجد",
          note: "الاحتساب مبيحركش فلوس ومبيعملش قيد — القيد بيتعمل عند الاعتماد، والصرف عند الصرف",
        },
        { label: "حالة الكشف", before: existing?.status ?? "—", after: String(run.status ?? "DRAFT") },
      ],
      journal: null,
      warnings,
    };
  });
}
