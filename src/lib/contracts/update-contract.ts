import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postContractReceivable } from "@/lib/contract-receivables";
import { postTreasuryTransaction, reverseTreasuryTransaction } from "@/lib/treasury";
import { closeOutJournalEntries } from "@/lib/journal-reversal";

const CONTRACT_RECEIVABLE_REFERENCE = "CONTRACT_RECEIVABLE";

/**
 * Save an edit to a contract.
 *
 * The edit can change the value, the cycle, the term or the payment method — and a
 * contract that was recognised and then changed has its old rent closed out with a
 * reason and the corrected one posted on top, so the receivable always says what
 * the contract says. A larger paid amount posts another receipt; terminating the
 * contract reverses the receipts it collected.
 *
 * The validation (which fields are legal, which transitions are allowed) stays in
 * the route. The writes live here so the window can run them inside a transaction
 * it throws away.
 */
export type ContractUpdated = {
  id: string;
  contractNumber: string;
  value: number;
  amountPaid: number;
  status: string;
  paymentMethod: string;
  scheduleReposted: boolean;
  receiptsReversed: number;
  extraReceipt: number;
};

export async function updateContract(input: {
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
  client?: typeof prisma;
}): Promise<ContractUpdated> {
  const { id, actorId, updateData, amountPaid, status, value, companyId, machineIds, billingCycle, startDate, endDate, paymentMethod } = input;

  const runOn = async (tx: AuditTx): Promise<ContractUpdated> => {
      const original = await tx.contract.findUnique({ where: { id }, select: { id: true, companyId: true, contractType: true, contractNumber: true, amountPaid: true, value: true, status: true, billingCycle: true, startDate: true, endDate: true, paymentMethod: true } });
      if (!original) throw Object.assign(new Error("العقد غير موجود"), { code: "P2025" });
      // A contract written before the schedule existed has no company to reverse
      // into; its recognition entry, if any, is in its own company anyway.
      const targetCompanyForReversal = original.companyId ?? "";
      const requestedPaid = amountPaid === undefined ? Number(original.amountPaid) : Number(amountPaid);
      if (!Number.isFinite(requestedPaid) || requestedPaid < 0 || requestedPaid > Number(value ?? original.value)) {
        throw Object.assign(new Error("المبلغ المدفوع غير صالح"), { code: "INVALID_CONTRACT_PAID_AMOUNT" });
      }
      if (requestedPaid < Number(original.amountPaid)) {
        throw Object.assign(new Error("تحصيلات العقد لا تُقلَّل بدون إذن استرداد"), { code: "CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED" });
      }
      if (requestedPaid > Number(original.amountPaid)) {
        if (status === "TERMINATED") {
          throw Object.assign(new Error("أنهِ العقد قبل تسجيل تحصيلات إضافية"), { code: "COLLECTION_ON_TERMINATION" });
        }
        const targetCompanyId = companyId !== undefined ? companyId : original.companyId;
        if (!targetCompanyId) throw Object.assign(new Error("الشركة مطلوبة لتحصيل العقد"), { code: "COMPANY_REQUIRED" });
        if (original.companyId && targetCompanyId !== original.companyId) {
          throw Object.assign(new Error("الشركة لا تتغير بعد تحصيل على العقد"), { code: "COMPANY_LOCKED_BY_COLLECTION" });
        }
        await postTreasuryTransaction(tx, {
          companyId: targetCompanyId,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: Number((requestedPaid - Number(original.amountPaid)).toFixed(2)),
          description: `تحصيل عقد ${original.contractNumber}`,
          partyType: original.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_CONTRACT",
          contractId: original.id,
          createdBy: actorId,
        });
      }
      if (status === "TERMINATED" && original.status === "ACTIVE") {
        const receipts = await tx.treasuryTransaction.findMany({
          where: { contractId: id, partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] }, voucherType: "RECEIPT", status: "POSTED", isDeleted: false, reversedTransactionId: null },
          select: { id: true },
        });
        for (const receipt of receipts) await reverseTreasuryTransaction(tx, receipt.id, actorId, `إلغاء العقد ${original.contractNumber}`);
        updateData.amountPaid = 0;
      }
      if (machineIds) {
        await tx.contractMachine.deleteMany({ where: { contractId: id } });
      }

      const updated = await tx.contract.update({
        where: { id },
        data: {
          ...updateData,
          ...(machineIds && {
            machines: {
              create: machineIds.map((machineId: string) => ({
                machineId,
              })),
            },
          }),
        },
        include: {
          customer: true,
          company: true,
          machines: {
            include: { machine: true },
          },
          visits: true,
        },
      });

      // The schedule follows the contract. A contract that was recognised and
      // then changed — another value, another cycle, another term, or turned
      // from «آجل» to cash — has its old entry closed out with a reason and the
      // corrected one posted on top, so the receivable always says what the
      // contract says. Closing out the net first is what keeps a second edit
      // from reversing the first one twice.
      const scheduleChanged =
        value !== undefined || billingCycle !== undefined || startDate !== undefined || endDate !== undefined || paymentMethod !== undefined;
      const recognised = await tx.journalEntry.count({
        where: { referenceId: id, referenceType: { equals: CONTRACT_RECEIVABLE_REFERENCE, mode: "insensitive" } },
      });
      const scheduled = await tx.contractInstallment.count({ where: { contractId: id } });
      if (scheduleChanged && (recognised > 0 || scheduled > 0)) {
        if (recognised > 0) {
          await closeOutJournalEntries(tx, {
            referenceTypes: [CONTRACT_RECEIVABLE_REFERENCE],
            referenceId: id,
            companyId: updated.companyId ?? targetCompanyForReversal,
            reason: `تعديل العقد ${updated.contractNumber} — إعادة تقدير الإيجار المستحق`,
            reversalReferenceType: "CONTRACT_RECEIVABLE_REVERSAL",
          });
        }
        await tx.contractInstallment.deleteMany({ where: { contractId: id } });
        await postContractReceivable(tx, {
          id: updated.id,
          contractNumber: updated.contractNumber,
          companyId: updated.companyId,
          contractType: updated.contractType,
          paymentMethod: updated.paymentMethod,
          startDate: updated.startDate,
          endDate: updated.endDate,
          billingCycle: updated.billingCycle as "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "YEARLY",
          value: Number(updated.value),
        });
      }
  

    return {
      id: updated.id,
      contractNumber: updated.contractNumber,
      value: Math.round(Number(updated.value ?? 0) * 100) / 100,
      amountPaid: Math.round(Number(updated.amountPaid ?? 0) * 100) / 100,
      status: String(updated.status),
      paymentMethod: String(updated.paymentMethod),
      scheduleReposted: Boolean(scheduleChanged),
      receiptsReversed: Number(updateData.amountPaid === 0 && status === "TERMINATED" ? 1 : 0),
      extraReceipt: Math.round((requestedPaid - Number(original.amountPaid)) * 100) / 100,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
