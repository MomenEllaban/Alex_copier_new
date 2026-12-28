import { previewInRollback } from "@/lib/preview";
import { formatEgyptDateDDMMYYYY } from "@/lib/datetime";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What adding a machine will do, before it is saved.
 *
 * A machine is how the customer is identified on every invoice, contract and
 * workshop row, and the owner it is registered to is the customer whose account
 * the machine's history lands on. The window runs the same create inside a
 * transaction it throws away and shows the serial, the owner, the status and the
 * price the company paid.
 */
export async function previewCreateMachine(input: {
  data: Record<string, unknown>;
  currentOwnerId: string | null;
  companyId: string | null;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;
    const created = await db.machine.create({
      data: {
        ...(input.data as Record<string, unknown>),
        currentOwnerId: input.currentOwnerId,
        companyId: input.companyId,
      } as never,
      include: {
        currentOwner: { select: { name: true } },
        company: { select: { name: true, nameAr: true } },
      },
    });

    const label = [created.manufacturer, created.model].filter(Boolean).join(" ") || created.serialNumber;
    const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

    return {
      kind: "ماكينة جديدة",
      reference: created.serialNumber,
      party: created.currentOwner?.name ? { label: "المالك", name: created.currentOwner.name } : null,
      amounts: [
        { label: "سعر الشراء", value: money(created.purchasePrice), format: "money", emphasis: true },
        { label: "سعر البيع", value: money(created.salePrice), format: "money" },
      ],
      effects: [
        {
          label: "الماكينة",
          before: "—",
          after: `${label} — ${created.serialNumber}`,
          note: "الرقم التسلسلي هو اللي بتتعرف بيه في كل فاتورة وعقد وحركة ورشة",
        },
        {
          label: "المالك الحالي",
          before: "—",
          after: created.currentOwner?.name ?? "من غير مالك (في المخزن)",
          note: created.currentOwner?.name
            ? "هيتسجل سطر ملكية للعميل ده بتاريخ النهارده"
            : "الماكينة هتتسجل من غير مالك لحد ما تتبيع أو تتسلم",
        },
        {
          label: "الشركة",
          before: "—",
          after: created.company?.nameAr || created.company?.name || "من غير شركة",
        },
        { label: "الحالة", before: "—", after: String(created.currentStatus) },
        {
          label: "تاريخ الشراء",
          before: "—",
          after: created.purchaseDate ? formatEgyptDateDDMMYYYY(new Date(created.purchaseDate)) : "—",
        },
      ],
      warnings: [],
    };
  });
}
