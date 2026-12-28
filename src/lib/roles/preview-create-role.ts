import { previewInRollback } from "@/lib/preview";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What creating a role will do, before it is saved.
 *
 * A role is a permission: the pages it can open and the actions it can take. A new
 * role copies them from a chosen role, so the window runs the same create and copy
 * inside a transaction it throws away and says how many pages and actions the role
 * inherits — naming the ones that reach money, because «زميل ليه نفس صلاحيات
 * المحاسب» should not be discovered after someone opens the treasury.
 */
const SENSITIVE_PAGES: Record<string, string> = {
  treasury: "الخزينة",
  payroll: "الرواتب",
  invoices: "الفواتير",
  purchases: "المشتريات",
  customers: "العملاء",
  suppliers: "الموردين",
  reports: "التقارير",
  rolesPermissions: "الأدوار والصلاحيات",
  settings: "الإعدادات",
  accounting: "الحسابات",
};

export async function previewCreateRole(input: {
  key: string;
  name: string;
  description: string | null;
  copyFromKey: string | null;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;
    const source = input.copyFromKey
      ? await db.role.findUnique({ where: { key: input.copyFromKey }, select: { id: true, name: true } })
      : null;

    const created = await db.role.create({
      data: {
        key: input.key,
        name: input.name,
        description: input.description,
        isSystem: false,
        sortOrder: 900,
      },
      select: { id: true },
    });

    let pages: { pageId: string }[] = [];
    let actions: { actionId: string }[] = [];
    if (source) {
      const [sourcePages, sourceActions] = await Promise.all([
        db.rolePage.findMany({ where: { roleId: source.id, canView: true }, select: { pageId: true } }),
        db.roleActionPermission.findMany({
          where: { roleId: source.id, isAllowed: true },
          select: { actionId: true },
        }),
      ]);
      pages = sourcePages;
      actions = sourceActions;
      if (pages.length > 0) {
        await db.rolePage.createMany({
          data: pages.map((p) => ({ roleId: created.id, pageId: p.pageId, canView: true })),
        });
      }
      if (actions.length > 0) {
        await db.roleActionPermission.createMany({
          data: actions.map((a) => ({ roleId: created.id, actionId: a.actionId, isAllowed: true })),
        });
      }
    }

    const pageKeys =
      pages.length > 0
        ? (
            await db.page.findMany({
              where: { id: { in: pages.map((p) => p.pageId) } },
              select: { key: true },
            })
          ).map((p) => p.key)
        : [];
    const moneyPages = pageKeys.filter((key) => SENSITIVE_PAGES[key]).map((key) => SENSITIVE_PAGES[key]);

    return {
      kind: "دور جديد",
      reference: input.key,
      party: null,
      amounts: [
        { label: "شاشات هيشوفها", value: pages.length, format: "count", emphasis: true },
        { label: "صلاحيات أفعال", value: actions.length, format: "count" },
      ],
      effects: [
        {
          label: "الدور",
          before: "—",
          after: `${input.name} (${input.key})`,
          note: "الدور بيتعمل فاضي أو ناسخ من دور تاني، وبيتظبط من مصفوفة الصلاحيات بعد كده",
        },
        {
          label: "بياخد صلاحيات من",
          before: "—",
          after: source ? source.name : "من غير نسخ — بيبدأ من غير أي صلاحية",
          note: source
            ? "نفس الشاشات والأفعال المفتوحة في الدور المصدر بتتنسخ في نفس الحفظ"
            : "اختار دور تنسخ منه عشان الدور الجديد يبقى مفيد من أول لحظة",
        },
        {
          label: "الوصول للفلوس",
          before: "—",
          after: moneyPages.length > 0 ? moneyPages.join("، ") : "مفيش وصول لشاشات الفلوس",
          note: moneyPages.length > 0
            ? "الدور ده هيقدر يفتح شاشات بتتعامل مع فلوس — راجعها قبل ما تسنده لحد"
            : "مفيش شاشة فلوس ضمن اللي اتنسخ",
        },
      ],
      warnings: moneyPages.length > 0
        ? [`الدور الجديد بيوصل لـ ${moneyPages.join("، ")}. أي حد هيتحط عليه هيشوفها من أول لحظة.`]
        : [],
    };
  });
}
