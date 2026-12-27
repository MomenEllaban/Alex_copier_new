import { prisma } from "@/lib/prisma";
import { getCompanyHrSettings } from "@/lib/services/hr/hr-settings-service";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What saving the payroll policies will change, before it changes them.
 *
 * Settings move no cash by themselves, but every figure on the next sheet comes
 * out of them: the daily rate that turns an absence into a deduction, the
 * overtime rate, the insurance shares, the tax exemption, whether attendance
 * deducts at all. The window lists what actually changed, old value against new,
 * and says what each one does to the next calculation — so a rate typed by
 * mistake is visible before a sheet is built on it.
 */
type SettingRow = Record<string, unknown>;

const FIELDS: {
  key: string;
  label: string;
  effect: string;
  kind?: "number" | "bool" | "text";
}[] = [
  { key: "standardWorkingDays", label: "أيام العمل في الشهر", effect: "بيحدد أجر اليوم اللي بيتخصم عنده الغياب", kind: "number" },
  { key: "dailyWorkingHours", label: "ساعات العمل في اليوم", effect: "بيحدد أجر الساعة اللي بيتحسب منه الإضافي والتأخير", kind: "number" },
  { key: "overtimeWeekdayRate", label: "معامل الإضافي في أيام العمل", effect: "كل ساعة إضافي بتتحسب بأجر الساعة × المعامل", kind: "number" },
  { key: "overtimeWeekendRate", label: "معامل الإضافي في الإجازات", effect: "كل ساعة إضافي في الإجازة بتتحسب بالمعامل ده", kind: "number" },
  { key: "absenceDeductionMultiplier", label: "معامل خصم الغياب", effect: "خصم يوم الغياب = أجر اليوم × المعامل", kind: "number" },
  { key: "lateGraceMinutes", label: "دقايق السماح في التأخير", effect: "التأخير أقل من كده مش بيتخصم", kind: "number" },
  { key: "attendanceTrackingEnabled", label: "خصم الغياب والتأخير من الحضور", effect: "لما يتقفل، الحضور بيتسجل للمعلومة بس ومفيش خصم تلقائي", kind: "bool" },
  { key: "insuranceEnabled", label: "التأمينات الاجتماعية", effect: "بتخصم حصة الموظف وتحمّل حصة الشركة على كل موظف محدد بالتأمين", kind: "bool" },
  { key: "insuranceEmployeeRate", label: "نسبة التأمين على الموظف %", effect: "بتتخصم من الأجر التأميني في كل كشف", kind: "number" },
  { key: "insuranceCompanyRate", label: "نسبة التأمين على الشركة %", effect: "بتتحمل كمصروف على الشركة في كل كشف", kind: "number" },
  { key: "insuranceMinSalary", label: "أقل أجر تأميني", effect: "الأجر التأميني مبيقلش عن كده", kind: "number" },
  { key: "insuranceMaxSalary", label: "أعلى أجر تأميني", effect: "الأجر التأميني مبيدخلش أكتر من كده", kind: "number" },
  { key: "taxEnabled", label: "ضريبة كسب العمل", effect: "بتتخصم من الموظفين المحددين بالضريبة في كل كشف", kind: "bool" },
  { key: "taxPersonalExemption", label: "الإعفاء الشخصي السنوي", effect: "بيقلل الوعاء الخاضع للضريبة قبل حساب الشرائح", kind: "number" },
  { key: "maxAdvancePercentOfSalary", label: "أقصى نسبة سلفة من الراتب %", effect: "بتحكم حد السلفة المسموح للموظف", kind: "number" },
  { key: "annualLeaveDefaultDays", label: "رصيد الإجازة السنوية", effect: "الرصيد الافتراضي للموظف الجديد", kind: "number" },
  { key: "workStartTime", label: "بداية يوم العمل", effect: "بيتحدد منه التأخير لو الموظف مالوش شيفت", kind: "text" },
  { key: "workEndTime", label: "نهاية يوم العمل", effect: "بيتحدد منه الانصراف المبكر", kind: "text" },
];

function same(a: unknown, b: unknown, kind?: string): boolean {
  if (kind === "bool") return Boolean(a) === Boolean(b);
  if (kind === "number") return Number(a ?? 0) === Number(b ?? 0);
  return String(a ?? "") === String(b ?? "");
}

export async function previewHrSettingsSave(options: {
  companyId: string;
  next: SettingRow;
}): Promise<ImpactPreview> {
  const { companyId, next } = options;
  const current = (await getCompanyHrSettings(companyId)) as unknown as SettingRow;
  const stored = await prisma.hrSetting.findUnique({ where: { companyId }, select: { id: true } });

  const changes = FIELDS.filter((f) => next[f.key] !== undefined && !same(current[f.key], next[f.key], f.kind));
  const warnings: string[] = [];

  const attendance = changes.find((c) => c.key === "attendanceTrackingEnabled");
  if (attendance && Boolean(next.attendanceTrackingEnabled)) {
    warnings.push(
      "بتشغّل خصم الغياب والتأخير من الحضور — من الكشف الجاي كل غياب وكل تأخير فوق دقايق السماح هيتخصم تلقائياً.",
    );
  }
  const insurance = changes.find((c) => c.key === "insuranceEnabled");
  if (insurance && Boolean(next.insuranceEnabled)) {
    warnings.push("بتشغّل التأمينات — حصة الموظف هتتخصم وحصة الشركة هتتحمل على كل موظف محدد بالتأمين.");
  }
  const tax = changes.find((c) => c.key === "taxEnabled");
  if (tax && Boolean(next.taxEnabled)) {
    warnings.push("بتشغّل ضريبة كسب العمل — هتتخصم من كل موظف محدد بالضريبة من الكشف الجاي.");
  }
  if (changes.length === 0) {
    warnings.push("مفيش أي تغيير في القيم — الحفظ هيسجل نفس الإعدادات زي ما هي.");
  }

  return {
    kind: "حفظ سياسات الرواتب",
    reference: null,
    party: null,
    amounts: [{ label: "عدد الإعدادات اللي بتتغير", value: changes.length, format: "count" }],
    effects:
      changes.length > 0
        ? changes.map((c) => ({
            label: c.label,
            before:
              c.kind === "bool"
                ? Boolean(current[c.key])
                  ? "مفعّل"
                  : "مقفول"
                : String(current[c.key] ?? "—"),
            after:
              c.kind === "bool"
                ? Boolean(next[c.key])
                  ? "مفعّل"
                  : "مقفول"
                : String(next[c.key] ?? "—"),
            note: c.effect,
          }))
        : [
            {
              label: "الإعدادات",
              before: "زي ما هي",
              after: "زي ما هي",
              note: stored ? "الحفظ هيسجل نفس القيم" : "أول حفظ للسياسات",
            },
          ],
    journal: null,
    warnings: [
      ...warnings,
      ...(changes.length > 0
        ? ["الإعدادات دي بتحكم الكشوف اللي تتحسب بعد الحفظ — الكشوف المحسوبة قبل كده مش بتتغير لوحدها."]
        : []),
    ],
  };
}
