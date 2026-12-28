import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { claimAudit, recordAudit } from "@/lib/audit";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { reverseTreasuryTransaction } from "@/lib/treasury";
import { AccountingError } from "@/lib/accounting/journal";

const CONTRACT_RECEIVABLE_REFERENCE = "CONTRACT_RECEIVABLE";

/**
 * Delete a contract without leaving its money behind.
 *
 * The receipts collected against it are reversed (with the reason the accountant
 * typed), the rent the contract recognised is closed out with a reversal of its
 * own, the receipts and visits stay in the records with their link detached, and
 * only then does the row go. Nothing that moved money is erased.
 *
 * It lives here so the window can run the same delete inside a transaction it
 * throws away and show what it reverses before it does.
 */
export type ContractDeleted = {
  contractNumber: string;
  receiptsReversed: number;
  receiptsTotal: number;
  receivableClosed: boolean;
  visitsDetached: number;
};

export async function deleteContract(input: {
  id: string;
  companyId: string;
  actorId: string;
  reason: string;
  client?: typeof prisma;
}): Promise<ContractDeleted> {
  const runOn = async (tx: AuditTx): Promise<ContractDeleted> => {
    const original = await tx.contract.findUnique({
      where: { id: input.id },
      select: { contractNumber: true, companyId: true },
    });
    if (!original) throw new AccountingError("العقد غير موجود", "NOT_FOUND", 404);

    const receipts = await tx.treasuryTransaction.findMany({
      where: {
        contractId: input.id,
        partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] },
        voucherType: "RECEIPT",
        status: "POSTED",
        isDeleted: false,
        reversedTransactionId: null,
      },
      select: { id: true, amount: true },
    });
    const receiptsTotal = Math.round(
      receipts.reduce((sum, receipt) => sum + Number(receipt.amount ?? 0), 0) * 100,
    ) / 100;
    for (const receipt of receipts) {
      await reverseTreasuryTransaction(
        tx,
        receipt.id,
        input.actorId,
        `حذف العقد ${original.contractNumber} — ${input.reason}`,
      );
    }

    // Some callers run this on a narrow client (a preview, a test double) that
    // has no journal delegate; the close-out below is what matters, and this read
    // only decides what the window says.
    const journal = (tx as unknown as { journalEntry?: { count?: (args: unknown) => Promise<number> } })
      .journalEntry;
    const recognisedBefore = journal?.count
      ? await journal.count({
          where: {
            referenceId: input.id,
            referenceType: { equals: CONTRACT_RECEIVABLE_REFERENCE, mode: "insensitive" },
          },
        })
      : 0;
    await closeOutJournalEntries(tx, {
      referenceTypes: [CONTRACT_RECEIVABLE_REFERENCE],
      referenceId: input.id,
      companyId: input.companyId || original.companyId || "",
      reason: `حذف العقد — ${input.reason}`,
      reversalReferenceType: "CONTRACT_RECEIVABLE_REVERSAL",
    });

    await tx.treasuryTransaction.updateMany({ where: { contractId: input.id }, data: { contractId: null } });
    const detached = await tx.visit.updateMany({ where: { contractId: input.id }, data: { contractId: null } });

    claimAudit("Contract");
    await tx.contract.delete({ where: { id: input.id } });
    await recordAudit(tx, {
      entity: "Contract",
      entityId: input.id,
      action: "DELETE",
      before: { id: input.id, companyId: original.companyId },
      after: { reason: input.reason, receiptsReversed: receipts.length },
    });

    return {
      contractNumber: original.contractNumber,
      receiptsReversed: receipts.length,
      receiptsTotal,
      receivableClosed: recognisedBefore > 0,
      visitsDetached: detached?.count ?? 0,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
