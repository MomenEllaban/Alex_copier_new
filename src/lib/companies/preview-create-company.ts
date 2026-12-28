import { prisma } from "@/lib/prisma";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a company will do, before it is saved.
 *
 * A company is not just a name: every screen that moves money needs its chart of
 * accounts, a treasury and its own settings, and a new company starts with none of
 * them. The window says that out loud, and counts the companies that already exist
 * so the reader sees where the new one sits.
 */
export async function previewCreateCompany(input: {
  name: string;
  nameAr: string | null;
  taxNumber: string | null;
}): Promise<ImpactPreview> {
  const [companies, sameName] = await Promise.all([
    prisma.company.count(),
    prisma.company.findFirst({
      where: { name: { equals: input.name, mode: "insensitive" } },
      select: { id: true, name: true },
    }),
  ]);
  if (sameName) {
    throw new Error("اسم الشركة مستخدم بالفعل");
  }

  return {
    kind: "شركة جديدة",
    reference: input.name,
    party: null,
    amounts: [
      { label: "الشركات في السيستم بعد الحفظ", value: companies + 1, format: "count", emphasis: true },
      { label: "الشركات دلوقتي", value: companies, format: "count" },
    ],
    effects: [
      {
        label: "الشركة",
        before: "—",
        after: input.nameAr ? `${input.nameAr} (${input.name})` : input.name,
        note: input.taxNumber ? `الرقم الضريبي ${input.taxNumber}` : "من غير رقم ضريبي",
      },
      {
        label: "دليل الحسابات",
        before: "—",
        after: "فاضي — بيتعمل من شاشة دليل الحسابات",
        note: "من غير دليل حسابات مفيش قيد ولا ميزانية ولا تقرير فلوس للشركة دي",
      },
      {
        label: "الخزينة",
        before: "—",
        after: "مفيش خزينة",
        note: "أول خزينة بتتعمل من شاشة الخزائن، ورصيدها الافتتاحي بيتسجل بسند وقيد",
      },
      {
        label: "الإعدادات",
        before: "—",
        after: "افتراضية",
        note: "إعدادات المخزون والرواتب بتبدأ بقيمها الافتراضية وتتظبط بعد كده",
      },
    ],
    warnings: [
      "الشركة بتتعمل فاضية: دليل حسابات وخزينة وإعدادات كلهم لسه فاضيين، ومحاسب الشركة لازم يظبطهم قبل أول فاتورة.",
    ],
  };
}
