import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Save an edit to a service request.
 *
 * The edit can move the status, assign or change the engineer, correct the
 * description or the priority, record the customer's rating, and — when the last
 * open request on a machine is finished — put that machine back in the warehouse,
 * the same way opening a request took it out.
 *
 * The validation (who may change what, which statuses are legal, a resolution note
 * before «تم الحل») stays in the route, because those refusals are the form's own
 * messages. The writes live here so the window can run them inside a transaction
 * it throws away.
 */
export type ServiceRequestUpdated = {
  id: string;
  requestNumber: string;
  status: string;
  priority: string;
  engineerName: string | null;
  machineReturned: boolean;
  customerRating: number | null;
  resolutionNote: string | null;
};

export async function updateServiceRequest(input: {
  id: string;
  data: Record<string, unknown>;
  previousStatus: string;
  previousEngineerId: string | null;
  machineId: string | null;
  client?: typeof prisma;
}): Promise<ServiceRequestUpdated> {
  const runOn = async (db: AuditTx): Promise<ServiceRequestUpdated> => {
    const updated = (await db.serviceRequest.update({
      where: { id: input.id },
      data: input.data as never,
      include: {
        customer: { select: { name: true } },
        engineer: { select: { name: true } },
        machine: { select: { serialNumber: true, currentStatus: true } },
      },
    })) as unknown as {
      id: string;
      requestNumber: string;
      status: string;
      priority: string;
      customerRating: number | null;
      resolutionNote: string | null;
      engineer?: { name: string } | null;
    };

    let machineReturned = false;
    const nextStatus = String(input.data.status ?? input.previousStatus);
    if ((nextStatus === "CLOSED" || nextStatus === "RESOLVED") && input.machineId) {
      const stillOpen = await db.serviceRequest.count({
        where: {
          machineId: input.machineId,
          id: { not: input.id },
          status: { notIn: ["CLOSED", "RESOLVED"] },
        },
      });
      if (stillOpen === 0) {
        const moved = await db.machine.updateMany({
          where: { id: input.machineId, currentStatus: "UNDER_MAINTENANCE" },
          data: { currentStatus: "IN_WAREHOUSE" },
        });
        machineReturned = moved.count > 0;
      }
    }

    return {
      id: updated.id,
      requestNumber: updated.requestNumber,
      status: String(updated.status),
      priority: String(updated.priority),
      engineerName: updated.engineer?.name ?? null,
      machineReturned,
      customerRating: updated.customerRating ?? null,
      resolutionNote: updated.resolutionNote ?? null,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}

/** The status words the screen prints, so a window speaks the same language. */
export const SERVICE_STATUS_WORD: Record<string, string> = {
  NEW: "جديد",
  ASSIGNED: "مسند لمهندس",
  VISITED: "اتزار",
  RESOLVED: "تم الحل",
  NOT_RESOLVED: "لم يتم الحل",
  CLOSED: "مقفول",
  CANCELLED: "ملغي",
};
