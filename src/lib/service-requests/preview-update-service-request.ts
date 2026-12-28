import { previewInRollback } from "@/lib/preview";
import { updateServiceRequest, SERVICE_STATUS_WORD } from "@/lib/service-requests/update-service-request";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What editing a service request will do, before it is saved.
 *
 * A status change can put a machine back in the warehouse, an assignment reaches
 * an engineer's phone, and a rating feeds the satisfaction report. The window runs
 * the same save inside a transaction it throws away and shows all three.
 */
export async function previewUpdateServiceRequest(input: {
  id: string;
  data: Record<string, unknown>;
  previous: {
    status: string;
    engineerName: string | null;
    priority: string;
    description: string;
    customerRating: number | null;
  };
  previousEngineerId: string | null;
  machineId: string | null;
  requestNumber: string;
}): Promise<ImpactPreview> {
  const { previous, ...rest } = input;

  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await updateServiceRequest({
      ...rest,
      previousStatus: previous.status,
      client: tx as never,
    });
    const word = (status: string) => SERVICE_STATUS_WORD[status] ?? status;

    const effects: ImpactLine[] = [
      {
        label: "حالة الطلب",
        before: word(previous.status),
        after: word(result.status),
        note:
          previous.status === result.status
            ? "الحالة زي ما هي"
            : "الحالة بتتغير، وده اللي بيحرك الجهاز والتقارير",
      },
      {
        label: "المهندس",
        before: previous.engineerName ?? "من غير تعيين",
        after: result.engineerName ?? "من غير تعيين",
        note:
          previous.engineerName === result.engineerName
            ? undefined
            : "الإسناد بيوصل إشعار للمهندس الجديد",
      },
    ];
    if (input.machineId) {
      effects.push({
        label: "الجهاز",
        before: result.machineReturned ? "تحت الصيانة" : "زي ما هو",
        after: result.machineReturned ? "رجع المخزن" : "زي ما هو",
        note: result.machineReturned
          ? "مفيش طلبات تانية مفتوحة على الجهاز، فرجع للمخزن"
          : "الجهاز بيفضل تحت الصيانة لو لسه فيه طلب مفتوح أو حالته اتغيرت من بره",
      });
    }
    if (result.customerRating !== null || previous.customerRating !== null) {
      effects.push({
        label: "تقييم العميل",
        before: previous.customerRating ?? "بدون تقييم",
        after: result.customerRating ?? "بدون تقييم",
        note: "التقييم بيدخل في تقرير رضا العملاء",
      });
    }
    if (result.resolutionNote) {
      effects.push({
        label: "ملاحظة الحل",
        before: "—",
        after: result.resolutionNote,
        note: "بتفضل مع الطلب كأثر للشغل اللي اتعمل",
      });
    }

    return {
      kind: "تعديل طلب خدمة",
      reference: input.requestNumber,
      party: result.engineerName ? { label: "المهندس", name: result.engineerName } : null,
      amounts: [],
      effects,
      journal: null,
      warnings: ["تعديل الطلب مش بيسجل فلوس — الفلوس بتتسجل في عرض السعر أو الفاتورة."],
    };
  });
}
