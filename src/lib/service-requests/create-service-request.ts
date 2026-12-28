import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-number";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Save a new service request.
 *
 * The request takes the next sequential number (SR-YYYY-NNNNNN), belongs to a
 * company, and — when it names a machine still in the warehouse — moves that
 * machine to «تحت الصيانة», because an open request means the machine is being
 * worked on, not sitting on a shelf. Nothing financial is posted here: a request
 * is work to do, not money.
 *
 * It lives here so the window can run the same save inside a transaction it
 * throws away and show the number, the machine and the engineer before they are
 * recorded.
 */
export type ServiceRequestCreated = {
  id: string;
  requestNumber: string;
  status: string;
  priority: string;
  companyId: string;
  customerName: string | null;
  description: string;
  engineerName: string | null;
  machineName: string | null;
  machineMoved: boolean;
  problems: number;
};

export async function createServiceRequest(input: {
  actorId: string;
  customerId: string;
  description: string;
  priority: string | null;
  locationId: string | null;
  machineId: string | null;
  engineerId: string | null;
  companyId: string | null;
  problems: { description: string }[];
  client?: typeof prisma;
}): Promise<ServiceRequestCreated> {
  const runOn = async (db: AuditTx): Promise<ServiceRequestCreated> => {
    const requestNumber = await nextDocumentNumber(db, "SERVICE_REQUEST");

    // Requests belong to a company; the customer's own company comes before the
    // actor's, so a request filed for a customer lands in the right books.
    let companyId = input.companyId;
    if (!companyId) {
      const [lastContract, lastSale] = await Promise.all([
        db.contract.findFirst({
          where: { customerId: input.customerId },
          orderBy: { createdAt: "desc" },
          select: { companyId: true },
        }),
        db.salesOrder.findFirst({
          where: { customerId: input.customerId },
          orderBy: { orderDate: "desc" },
          select: { companyId: true },
        }),
      ]);
      companyId = lastContract?.companyId ?? lastSale?.companyId ?? null;
    }
    if (!companyId) {
      throw new AccountingError("لا توجد شركة مرتبطة بالطلب", "COMPANY_REQUIRED", 400);
    }

    const created = (await db.serviceRequest.create({
      data: {
        customerId: input.customerId,
        description: input.description.trim(),
        ...(input.priority ? { priority: input.priority as never } : {}),
        ...(input.locationId ? { locationId: input.locationId } : {}),
        ...(input.machineId ? { machineId: input.machineId } : {}),
        ...(input.engineerId ? { engineerId: input.engineerId } : {}),
        companyId,
        requestNumber,
        ...(input.problems.length
          ? { problems: { create: input.problems.map((problem) => ({ description: problem.description })) } }
          : {}),
      },
      include: {
        customer: { select: { name: true } },
        machine: { select: { serialNumber: true, model: true } },
        engineer: { select: { name: true } },
        problems: { select: { id: true } },
      },
    })) as unknown as {
      id: string;
      requestNumber: string;
      status: string;
      priority: string;
      companyId: string | null;
      description: string;
      customer?: { name: string } | null;
      engineer?: { name: string } | null;
      machine?: { serialNumber: string; model: string | null } | null;
      problems: { id: string }[];
    };

    let machineMoved = false;
    if (input.machineId) {
      const moved = await db.machine.updateMany({
        where: { id: input.machineId, currentStatus: "IN_WAREHOUSE" },
        data: { currentStatus: "UNDER_MAINTENANCE" },
      });
      machineMoved = moved.count > 0;
    }

    return {
      id: created.id,
      requestNumber: created.requestNumber,
      status: String(created.status),
      priority: String(created.priority),
      companyId: created.companyId ?? companyId,
      customerName: created.customer?.name ?? null,
      description: created.description,
      engineerName: created.engineer?.name ?? null,
      machineName: created.machine
        ? `${created.machine.serialNumber}${created.machine.model ? ` — ${created.machine.model}` : ""}`
        : null,
      machineMoved,
      problems: created.problems.length,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
