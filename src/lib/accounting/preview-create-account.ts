import { previewInRollback } from "@/lib/preview";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a ledger account will do, before it is saved.
 *
 * An account carries no money of its own, but it is where money will be posted
 * from now on: the window says which side of the books it sits on, how many
 * accounts already carry that type, and that the code is free — the three things
 * that decide whether a new account is useful or a duplicate with a different name.
 */
const TYPE_LABEL: Record<string, string> = {
  ASSET: "أصول",
  LIABILITY: "خصوم",
  EQUITY: "حقوق ملكية",
  REVENUE: "إيرادات",
  EXPENSE: "مصروفات",
};

export async function previewCreateAccount(input: {
  companyId: string;
  code: string;
  name: string;
  accountType: string;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;
    const [sameType, taken, sameName] = await Promise.all([
      db.account.count({ where: { companyId: input.companyId, accountType: input.accountType as never } }),
      db.account.findFirst({ where: { companyId: input.companyId, code: input.code }, select: { id: true } }),
      db.account.findFirst({
        where: { companyId: input.companyId, name: { equals: input.name, mode: "insensitive" } },
        select: { code: true, name: true },
      }),
    ]);
    if (taken) {
      throw new Error(`الكود ${input.code} مستخدم بالفعل في هذه الشركة.`);
    }

    const label = TYPE_LABEL[input.accountType] ?? input.accountType;

    return {
      kind: "حساب جديد في دليل الحسابات",
      reference: input.code,
      party: null,
      amounts: [
        { label: "حسابات نفس النوع دلوقتي", value: sameType, format: "count", emphasis: true },
        { label: "حركات على الحساب الجديد", value: 0, format: "count" },
      ],
      effects: [
        {
          label: "الحساب",
          before: "—",
          after: `${input.code} — ${input.name}`,
          note: `هيتضاف تحت نوع «${label}» وهيظهر في الميزانية وميزان المراجعة من أول حركة عليه`,
        },
        {
          label: "الكود",
          before: "—",
          after: input.code,
          note: "الكود فاضي في الشركة دي، فمفيش حسابين بنفس الرقم",
        },
        {
          label: "النوع",
          before: "—",
          after: label,
        },
      ],
      warnings: sameName
        ? [`في حساب تاني بنفس الاسم برقم ${sameName.code} — راجع إنك مش بتعمل حساب مكرر.`]
        : [],
    };
  });
}
