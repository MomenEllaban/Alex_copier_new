import { previewInRollback } from "@/lib/preview";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing a machine will do, before it is saved.
 *
 * The one edit that matters beyond the row is a change of owner: it moves the
 * machine to another customer and writes the ownership row that says when it
 * changed hands. The window runs the same update in a transaction it throws away
 * and shows the owner before and after, the status and the price — and says the
 * ownership row is written, because a machine with no trail is a machine nobody
 * can prove belonged to anyone.
 */
export async function previewUpdateMachine(input: {
  id: string;
  data: Record<string, unknown>;
  ownerChanged: boolean;
  effectiveCompanyId: string | null;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const db = tx as unknown as typeof import("@/lib/prisma").prisma;
    const previous = await db.machine.findUnique({
      where: { id: input.id },
      select: {
        serialNumber: true,
        currentStatus: true,
        purchasePrice: true,
        salePrice: true,
        currentOwner: { select: { name: true } },
      },
    });

    const updated = await db.machine.update({
      where: { id: input.id },
      data: input.data as never,
      include: { currentOwner: { select: { name: true } } },
    });

    const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;
    const effects: ImpactPreview["effects"] = [
      {
        label: "المالك",
        before: previous?.currentOwner?.name ?? "من غير مالك",
        after: updated.currentOwner?.name ?? "من غير مالك",
        note: input.ownerChanged
          ? "هيتكتب سطر ملكية جديد بتاريخ النهارده — الماكينة بتغير يدها"
          : "المالك زي ما هو، فمفيش سطر ملكية جديد",
      },
      {
        label: "الحالة",
        before: String(previous?.currentStatus ?? "—"),
        after: String(updated.currentStatus),
      },
      {
        label: "سعر الشراء",
        before: money(previous?.purchasePrice),
        after: money(updated.purchasePrice),
        format: "money",
      },
      {
        label: "سعر البيع",
        before: money(previous?.salePrice),
        after: money(updated.salePrice),
        format: "money",
      },
    ];

    return {
      kind: "تعديل ماكينة",
      reference: updated.serialNumber,
      party: updated.currentOwner?.name ? { label: "المالك", name: updated.currentOwner.name } : null,
      amounts: [
        { label: "سعر الشراء بعد التعديل", value: money(updated.purchasePrice), format: "money", emphasis: true },
        { label: "سعر البيع بعد التعديل", value: money(updated.salePrice), format: "money" },
      ],
      effects,
      warnings: input.ownerChanged
        ? ["تغيير المالك بيسجل سطر ملكية جديد — السطور القديمة بتفضل زي ما هي في تاريخ الماكينة."]
        : [],
    };
  });
}
