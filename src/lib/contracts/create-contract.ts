import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { nextContractNumber } from "@/lib/contract-number";
import { postContractReceivable } from "@/lib/contract-receivables";
import { postTreasuryTransaction } from "@/lib/treasury";

/**
 * Create a contract.
 *
 * The contract takes the next number, binds its machines (and takes a machine that
 * belongs to no company into the company that owns the contract), recognises a
 * deferred rent on the customer so the receivable exists from the day it starts,
 * and — when money was collected with it — posts the receipt into a real treasury.
 *
 * It lives here so the window can run the same save inside a transaction it throws
 * away and show the number, the receivable and the receipt before they are written.
 */
export type ContractCreated = {
  id: string;
  contractNumber: string;
  contractType: string;
  paymentMethod: string;
  customerName: string | null;
  value: number;
  paid: number;
  machineCount: number;
  companyId: string;
  receivablePosted: boolean;
};

export async function createContract(input: {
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
  client?: typeof prisma;
}): Promise<ContractCreated> {
  const runOn = async (tx: AuditTx): Promise<ContractCreated> => {
    const contractNumber = await nextContractNumber(tx as never);

    // A machine with no company yet joins the contract's company, so it stops
    // being an unowned machine the moment it is put under a contract.
    if (input.machineIds?.length) {
      const rows = await tx.machine.findMany({
        where: { id: { in: input.machineIds } },
        select: { id: true, companyId: true },
      });
      const unowned = rows.filter((row) => !row.companyId).map((row) => row.id);
      if (unowned.length > 0) {
        await tx.machine.updateMany({ where: { id: { in: unowned } }, data: { companyId: input.companyId } });
      }
    }

    const created = await tx.contract.create({
      data: {
        contractType: input.contractType as never,
        billingCycle: input.billingCycle as never,
        customerId: input.customerId,
        companyId: input.companyId,
        startDate: input.start,
        endDate: input.end,
        value: input.value,
        amountPaid: 0,
        paymentMethod: input.paymentMethod as never,
        visitLimit: input.visitLimit != null ? Number(input.visitLimit) : undefined,
        costPerCopy: input.costPerCopy != null ? Number(input.costPerCopy) : undefined,
        earlyTerminationFee:
          input.earlyTerminationFee != null ? Number(input.earlyTerminationFee) : undefined,
        notes: input.notes ?? undefined,
        contractNumber,
        ...(input.machineIds?.length
          ? { machines: { create: input.machineIds.map((machineId) => ({ machineId })) } }
          : {}),
      },
      include: { customer: { select: { name: true } }, machines: { select: { id: true } } },
    });

    // A deferred («آجل») rent contract owes its rent from the day it starts: the
    // value is recognised on the customer and falls due over the contract's
    // cycles, instead of appearing only when the money is collected.
    await postContractReceivable(tx, {
      id: created.id,
      contractNumber,
      companyId: input.companyId,
      contractType: created.contractType,
      paymentMethod: created.paymentMethod,
      startDate: created.startDate,
      endDate: created.endDate,
      billingCycle: created.billingCycle as "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "YEARLY",
      value: Number(created.value),
    });

    if (input.paid > 0) {
      await postTreasuryTransaction(tx, {
        companyId: input.companyId,
        treasuryId: input.treasuryId ?? undefined,
        direction: "IN",
        voucherType: "RECEIPT",
        amount: input.paid,
        transactionDate: new Date(),
        description: `تحصيل عقد ${contractNumber}`,
        partyType: created.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_CONTRACT",
        contractId: created.id,
        customerId: created.customerId,
        createdBy: input.actorId,
      });
    }

    return {
      id: created.id,
      contractNumber,
      contractType: String(created.contractType),
      paymentMethod: String(created.paymentMethod),
      customerName: created.customer?.name ?? null,
      value: Math.round(Number(created.value ?? 0) * 100) / 100,
      paid: Math.round(input.paid * 100) / 100,
      machineCount: created.machines?.length ?? 0,
      companyId: created.companyId ?? input.companyId,
      receivablePosted: created.paymentMethod === "CREDIT",
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
