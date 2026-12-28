import { previewInRollback } from "@/lib/preview";
import { createServiceRequest } from "@/lib/service-requests/create-service-request";
import type { ImpactLine, ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What saving a service request will do, before it is saved.
 *
 * The number it takes, the company it lands in, the machine that goes under
 * maintenance, and the engineer it is assigned to. The window runs the same save
 * inside a transaction it throws away, so the number it shows is the number the
 * save writes.
 */
export async function previewCreateServiceRequest(input: {
  actorId: string;
  customerId: string;
  description: string;
  priority: string | null;
  locationId: string | null;
  machineId: string | null;
  engineerId: string | null;
  companyId: string | null;
  problems: { description: string }[];
}): Promise<ImpactPreview> {
  return previewInRollback<ImpactPreview>(async (tx) => {
    const result = await createServiceRequest({ ...input, client: tx as never });

    const effects: ImpactLine[] = [
      { label: "رقم الطلب", before: "—", after: result.requestNumber, note: "الرقم بيتاخد من المسلسل وقت الحفظ" },
      { label: "العميل", before: "—", after: result.customerName ?? "—" },
      { label: "الأولوية", before: "—", after: result.priority },
      { label: "المهندس", before: "—", after: result.engineerName ?? "من غير تعيين" },
      { label: "حالة الطلب", before: "—", after: result.status, note: "الطلب بيفتح جديد، والشغل عليه بيبدأ من شاشته" },
    ];
    if (result.machineName) {
      effects.push({
        label: "الجهاز",
        before: result.machineMoved ? "في المخزن" : "زي ما هو",
        after: result.machineMoved ? "تحت الصيانة" : "زي ما هو",
        note: result.machineMoved
          ? "الجهاز بيتنقل لحالة «تحت الصيانة» عشان الطلب مفتوح عليه"
          : "الجهاز مش في المخزن، فحالته مش بتتغير",
      });
    }
    if (result.problems > 0) {
      effects.push({
        label: "أعطال مسجلة",
        before: 0,
        after: result.problems,
        format: "count",
        note: "كل عطل بيتسجل سطر لوحده مع الطلب",
      });
    }

    return {
      kind: "طلب خدمة جديد",
      reference: result.requestNumber,
      party: result.customerName ? { label: "العميل", name: result.customerName } : null,
      amounts: [],
      effects,
      journal: null,
      warnings: ["طلب الخدمة مش بيسجل فلوس — الفلوس بتتسجل لما يتعمل عرض سعر أو فاتورة للشغل."],
    };
  });
}
