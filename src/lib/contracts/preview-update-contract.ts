import { previewInRollback } from "@/lib/preview";
import { updateContract } from "@/lib/contracts/update-contract";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing a contract will do, before it is saved.
 *
 * Changing the value, the cycle or the term re-posts the rent the contract
 * recognised: the old entry is closed out with a reason and the corrected one goes
 * on top, so the receivable always says what the contract says. Collecting more
 * posts another receipt; terminating reverses the ones already collected. The
 * window runs the same save inside a transaction it throws away.
 */
export async function previewUpdateContract(input: {
  id: string;
  actorId: string;
  updateData: Record<string, unknown>;
  amountPaid: unknown;
  status: string | undefined;
  value: unknown;
  companyId: string | undefined;
  machineIds: string[] | undefined;
  billingCycle: unknown;
  startDate: unknown;
  endDate: unknown;
  paymentMethod: unknown;
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await updateContract({ ...input, client: tx as never });
    const money = (value: number) => Math.round(value * 100) / 100;

    const effects: ImpactLine[] = [
      { label: "العقد", before: result.contractNumber, after: result.contractNumber },
      { label: "القيمة", before: "—", after: money(result.value), format: "money" },
      {
        label: "المدفوع",
        before: money(result.amountPaid - result.extraReceipt),
        after: money(result.amountPaid),
        format: "money",
        note:
          result.extraReceipt > 0
            ? "الزيادة بتتسجل سند استلام في الخزينة"
            : "المبلغ المدفوع زي ما هو",
      },
      {
        label: "حالة العقد",
        before: "—",
        after: result.status,
        note: result.status === "TERMINATED" ? "الإنهاء بيعكس سندات التحصيل اللي على العقد" : undefined,
      },
    ];
    if (result.scheduleReposted) {
      effects.push({
        label: "الإيجار المستحق",
        before: "القيد القديم",
        after: "بيتقفل ويتسجل من جديد",
        note: "القيد القديم بيتقفل بقيد عكسي بسبب مكتوب، والقيد المصحح بيتسجل فوقه",
      });
    }

    return {
      kind: "تعديل عقد",
      reference: result.contractNumber,
      party: null,
      amounts: [
        { label: "قيمة العقد", value: money(result.value), format: "money", emphasis: true },
        { label: "المدفوع", value: money(result.amountPaid), format: "money" },
      ],
      effects,
      journal: null,
      warnings: [
        result.status === "TERMINATED"
          ? "الإنهاء بيعكس التحصيلات — راجع الفلوس اللي هترجع قبل ما تضغط."
          : "تعديل القيمة أو المدة بيعيد تسجيل الإيجار المستحق على العميل.",
      ],
    };
  });
}
