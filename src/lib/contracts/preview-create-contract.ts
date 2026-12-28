import { previewInRollback } from "@/lib/preview";
import { createContract } from "@/lib/contracts/create-contract";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What creating a contract will do, before it is saved.
 *
 * The number it takes, the machines it binds (and any machine that joins the
 * company because of it), the rent it recognises on the customer when the contract
 * is deferred, and the receipt it posts into a treasury when money was collected.
 * The window runs the same save inside a transaction it throws away, so the number
 * and the figures it shows are the save's own.
 */
export async function previewCreateContract(input: {
  actorId: string;
  companyId: string;
  customerId: string;
  contractType: string;
  billingCycle: string;
  start: Date;
  end: Date;
  value: number;
  paid: number;
  paymentMethod: string;
  treasuryId: string | null;
  visitLimit: number | string | null;
  costPerCopy: number | string | null;
  earlyTerminationFee: number | string | null;
  notes: string | null;
  machineIds: string[] | null;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await createContract({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const effects: ImpactLine[] = [
      { label: "رقم العقد", before: "—", after: result.contractNumber, note: "الرقم بيتاخد من المسلسل وقت الحفظ" },
      { label: "العميل", before: "—", after: result.customerName ?? "—" },
      {
        label: "قيمة العقد",
        before: "—",
        after: money(result.value),
        format: "money",
        note: "القيمة اللي العقد بيسجلها، مش المبلغ المدفوع",
      },
      {
        label: "المدفوع مع العقد",
        before: "—",
        after: money(result.paid),
        format: "money",
        note: result.paid > 0 ? "بيتسجل سند استلام في الخزينة" : "مفيش مبلغ مدفوع، فمفيش سند",
      },
    ];

    if (result.receivablePosted) {
      effects.push({
        label: "مديونية العميل",
        before: "—",
        after: money(result.value - result.paid),
        format: "money",
        note: "عقد آجل: الإيجار بيتسجل على العميل من أول يوم، وبيستحق على دورات العقد",
      });
    }
    if (result.machineCount > 0) {
      effects.push({
        label: "الأجهزة",
        before: "—",
        after: result.machineCount,
        format: "count",
        note: "الأجهزة بترتبط بالعقد، والجهاز اللي من غير شركة بينضم لشركة العقد",
      });
    }

    return {
      kind: "عقد جديد",
      reference: result.contractNumber,
      party: result.customerName ? { label: "العميل", name: result.customerName } : null,
      amounts: [
        { label: "قيمة العقد", value: money(result.value), format: "money", emphasis: true },
        { label: "المدفوع", value: money(result.paid), format: "money" },
      ],
      effects,
      journal: null,
      warnings: [
        result.receivablePosted
          ? "العقد آجل، فالمديونية بتظهر على العميل من أول يوم — مش لما الفلوس تتقبض."
          : "العقد نقدي، فمفيش مديونية بتتسجل على العميل من العقد نفسه.",
      ],
    };
  });
}
