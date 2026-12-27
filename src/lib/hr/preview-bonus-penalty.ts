import { previewInRollback } from "@/lib/preview";
import { createBonus, createPenalty } from "@/lib/services/hr/bonus-penalty-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What recording a bonus or a penalty will do, before it does it.
 *
 * Neither moves cash by itself: a bonus raises the employee's gross on the
 * sheet for its month, a penalty raises his deductions. What the accountant
 * needs to see is the sheet: what the employee's net is now, what it becomes,
 * and what the month's total becomes — with the note that a month not calculated
 * yet takes the amount when it is. The amounts come from the same create the save
 * runs, inside a transaction the window throws away, so a percentage of basic or
 * a daily-rate penalty is the save's own arithmetic.
 */
export async function previewBonusPenalty(options: {
  kind: "bonus" | "penalty";
  companyId: string;
  actorId: string;
  employeeId: string;
  targetMonth: number;
  targetYear: number;
  title?: string;
  amount?: number;
  calcType?: string;
  percentage?: number;
  deductionDays?: number;
  reason?: string;
  bonusType?: string;
  penaltyType?: string;
  force?: boolean;
}): Promise<ImpactPreview> {
  const { kind, companyId, actorId, employeeId, targetMonth, targetYear } = options;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const employee = await tx.employee.findUnique({
      where: { id: employeeId },
      select: { fullName: true, fullNameAr: true, code: true, baseSalary: true, companyId: true },
    });
    if (!employee) throw new Error("الموظف غير موجود");

    const created =
      kind === "bonus"
        ? await createBonus({
            companyId,
            actorId,
            employeeId,
            title: options.title || "حافز",
            bonusType: options.bonusType || "PERFORMANCE",
            calcType: options.calcType === "PERCENTAGE_OF_BASIC" ? "PERCENTAGE_OF_BASIC" : "FIXED_AMOUNT",
            percentage: options.percentage,
            amount: options.amount,
            targetMonth,
            targetYear,
            reason: options.reason,
            force: options.force,
            client: tx as never,
          })
        : await createPenalty({
            companyId,
            actorId,
            employeeId,
            title: options.title || "جزاء",
            penaltyType: options.penaltyType || "ADMINISTRATIVE",
            calcType: options.calcType === "DAILY_RATE" ? "DAILY_RATE" : "FIXED_AMOUNT",
            deductionDays: options.deductionDays,
            amount: options.amount,
            targetMonth,
            targetYear,
            reason: options.reason || "",
            force: options.force,
            client: tx as never,
          });

    const amount = Math.round(Number((created as { amount?: number })?.amount ?? 0) * 100) / 100;

    // The sheet for that month, if it has been calculated: this is the figure
    // the bonus or the penalty actually changes.
    const period = await tx.payrollPeriod.findUnique({
      where: { companyId_month_year: { companyId, month: targetMonth, year: targetYear } },
      select: { id: true },
    });
    const run = period
      ? await tx.payrollRun.findFirst({
          where: { companyId, periodId: period.id, scopeKey: "MONTHLY" },
          select: { id: true, status: true, totalNet: true, totalDeductions: true, totalBonuses: true, totalPenalties: true },
        })
      : null;
    const item = run
      ? await tx.payrollItem.findFirst({
          where: { payrollRunId: run.id, employeeId },
          select: { netSalary: true, totalDeductions: true },
        })
      : null;

    const netBefore = item ? Math.round(Number(item.netSalary || 0) * 100) / 100 : null;
    const netAfter = netBefore === null ? null : kind === "bonus" ? netBefore + amount : Math.max(0, netBefore - amount);
    const runNetBefore = run ? Math.round(Number(run.totalNet || 0) * 100) / 100 : null;
    const runNetAfter = runNetBefore === null ? null : kind === "bonus" ? runNetBefore + amount : runNetBefore - amount;

    return {
      kind: kind === "bonus" ? "تسجيل حافز" : "تسجيل جزاء",
      reference: `${targetMonth}/${targetYear}`,
      party: { label: "الموظف", name: employee.fullNameAr || employee.fullName || "الموظف" },
      amounts: [
        { label: kind === "bonus" ? "قيمة الحافز" : "قيمة الجزاء", value: amount, emphasis: true },
        ...(netBefore !== null
          ? [
              { label: "صافي الموظف قبل", value: netBefore },
              { label: "صافي الموظف بعد", value: netAfter ?? 0 },
            ]
          : []),
      ],
      effects: [
        // When the month has no sheet yet there is no before and no after to
        // print: the window says the sentence instead of two dashes. The dialog
        // only renders a line's note when it has no before/after pair.
        netBefore === null
          ? {
              label: kind === "bonus" ? "صافي الموظف في كشف الشهر" : "خصم الموظف في كشف الشهر",
              note: "كشف الشهر لسه ما اتحسبش — المبلغ هيدخل لما يتحسب",
            }
          : {
              label: kind === "bonus" ? "صافي الموظف في كشف الشهر" : "خصم الموظف في كشف الشهر",
              before: netBefore,
              after: netAfter,
              note: "بيتطبق على الكشف المحسوب فوراً، ولو الكشف اتحسب تاني المبلغ بيدخل معاه",
            },
        ...(runNetBefore !== null
          ? [
              {
                label: "صافي كشف الشهر كله",
                before: runNetBefore,
                after: runNetAfter,
              },
            ]
          : []),
        {
          label: "الخزينة",
          before: "بدون تغيير",
          after: "بدون تغيير",
          note: kind === "bonus" ? "الحافز بيتصرف مع المرتب، مش لوحده" : "الجزاء بيتخصم من المرتب، مش بيتحصل نقداً",
        },
        {
          label: kind === "bonus" ? "حالة الحافز" : "حالة الجزاء",
          before: "—",
          after: "معتمد",
        },
      ],
      journal: null,
      warnings: [
        ...(run && run.status !== "DRAFT"
          ? [
              `كشف الشهر حالته ${run.status} — المبلغ الجديد هيدخل الكشف لما يتعاد احتسابه، أو هيفضل مستحق للموظف لحد الشهر الجاي.`,
            ]
          : []),
        ...(kind === "penalty" && netAfter !== null && netAfter === 0
          ? ["الخصم بيغطي صافي الموظف بالكامل — الصافي بينزل صفر مش بالسالب."]
          : []),
      ],
    };
  });
}
