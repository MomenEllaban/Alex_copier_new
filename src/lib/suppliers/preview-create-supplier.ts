import { prisma } from "@/lib/prisma";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a supplier will do, before it is saved.
 *
 * A supplier carries no balance of his own: what the company owes him comes from
 * his purchases and his payments, and his opening balance only ever arrives from
 * the opening-balances screen. The window says that, so nobody expects a debt to
 * appear from the card, and it counts the suppliers the company already has.
 */
export async function previewCreateSupplier(input: {
  name: string;
  companyId: string;
  phone: string | null;
}): Promise<ImpactPreview> {
  const [company, suppliers] = await Promise.all([
    prisma.company.findUnique({ where: { id: input.companyId }, select: { name: true, nameAr: true } }),
    prisma.supplier.count({ where: { companyId: input.companyId } }),
  ]);

  return {
    kind: "مورد جديد",
    reference: input.name,
    party: { label: "المورد", name: input.name },
    amounts: [
      { label: "الموردين في الشركة بعد الحفظ", value: suppliers + 1, format: "count", emphasis: true },
      { label: "رصيده عند الحفظ", value: 0, format: "money" },
    ],
    effects: [
      {
        label: "المورد",
        before: "—",
        after: `${input.name} — ${company?.nameAr || company?.name || ""}`.trim(),
        note: input.phone ? `رقم تليفونه ${input.phone}` : "من غير رقم تليفون",
      },
      {
        label: "رصيده",
        before: "—",
        after: 0,
        format: "money",
        note: "المورد ما لوش رصيد من الكارت — اللي بيتسجل هو فواتير الشراء والمدفوعات",
      },
      {
        label: "الرصيد الافتتاحي",
        before: "—",
        after: "من شاشة الأرصدة الافتتاحية",
        note: "لو الشركة مدينة له من قبل ما تشتغل على السيستم، رصيده بيتسجل من هناك بقيد",
      },
    ],
    warnings: [],
  };
}
