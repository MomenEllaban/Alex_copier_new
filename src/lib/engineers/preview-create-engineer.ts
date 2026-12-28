import { prisma } from "@/lib/prisma";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding an engineer will do, before it is saved.
 *
 * An engineer can be recorded on his own, linked to an existing login, or given a
 * new one. A new login is a permission, so the window says which account it creates
 * and what that account's role can reach — read from the ENGINEER role's own rows,
 * because that is where the reach is defined.
 *
 * The password never appears here in any form: not masked, not partial, not its
 * last characters. The window says an account will be created and that the
 * credentials are set when the save lands.
 */
const PAGE_LABEL: Record<string, string> = {
  dashboard: "الرئيسية",
  customers: "العملاء",
  machines: "الماكينات",
  serviceRequests: "طلبات الخدمة",
  contracts: "العقود",
  sales: "المبيعات",
  treasury: "الخزينة",
  payroll: "الرواتب",
  reports: "التقارير",
  inventory: "المخزون",
};

export async function previewCreateEngineer(input: {
  name: string;
  phone: string | null;
  commissionRate: number | null;
  baseSalary: number | null;
  account: { mode: "new" | "link" | "none"; phone?: string | null };
}): Promise<ImpactPreview> {
  const role = await prisma.role.findUnique({ where: { key: "ENGINEER" }, select: { id: true, name: true } });
  const pages = role
    ? await prisma.rolePage.findMany({
        where: { roleId: role.id, canView: true },
        select: { page: { select: { key: true, name: true } } },
      })
    : [];
  const reach = pages.map((row) => PAGE_LABEL[row.page.key] ?? row.page.name);
  const money = (value: number | null) => Math.round(Number(value ?? 0) * 100) / 100;

  const effects: ImpactPreview["effects"] = [
    {
      label: "المهندس",
      before: "—",
      after: input.name,
      note: input.phone ? `رقم تليفونه ${input.phone}` : "من غير رقم تليفون",
    },
    {
      label: "حساب الدخول",
      before: "—",
      after:
        input.account.mode === "new"
          ? `هيتعمل حساب جديد برقم ${input.account.phone ?? ""} بدور «${role?.name ?? "مهندس"}»`
          : input.account.mode === "link"
            ? "هيتربط بحساب موجود بدور مهندس"
            : "من غير حساب دخول — المهندس هيتسجل في السيستم بس",
      note:
        input.account.mode === "new"
          ? "كلمة المرور بتتحدد وقت الحفظ، ومش بتظهر في المعاينة ولا في أي شاشة تانية"
          : input.account.mode === "link"
            ? "الحساب الموجود هو اللي بيدخل، ومفيش كلمة مرور جديدة"
            : "من غير حساب، المهندس مش هيقدر يدخل على السيستم",
    },
  ];

  if (input.account.mode === "new" || input.account.mode === "link") {
    effects.push({
      label: "الحساب هيوصل لإيه",
      before: "—",
      after: reach.length > 0 ? reach.join("، ") : "الدور مالوش شاشات مفتوحة دلوقتي",
      note: "دي شاشات دور «مهندس» في مصفوفة الصلاحيات — أي تعديل عليها بيغير اللي الحساب ده بيشوفه",
    });
  }

  return {
    kind: "مهندس جديد",
    reference: input.name,
    party: { label: "المهندس", name: input.name },
    amounts: [
      { label: "نسبة العمولة", value: money(input.commissionRate), format: "money", emphasis: true },
      { label: "الراتب الأساسي", value: money(input.baseSalary), format: "money" },
    ],
    effects,
    warnings:
      input.account.mode === "new" && reach.some((label) => label === "الخزينة" || label === "الرواتب")
        ? [`دور «مهندس» بيفتح ${reach.filter((l) => l === "الخزينة" || l === "الرواتب").join(" و")} — راجع المصفوفة قبل ما تسلم الحساب.`]
        : [],
  };
}
