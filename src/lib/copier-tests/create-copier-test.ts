import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { nextDocumentNumber } from "@/lib/document-number";
import { syncMachineMeterFromTest } from "@/lib/copier-test-meter";

/**
 * Record a machine test.
 *
 * The test carries the machine's meter reading, so the machine card follows it. And
 * when money was collected with the test, the collection becomes a settlement in
 * the accountant's queue — the system never treats a collected amount as revenue
 * until that settlement is verified.
 *
 * It lives here so the window can run the same save inside a transaction it throws
 * away: the image upload stays in the route, because a preview cannot upload.
 */
export type CopierTestCreated = {
  id: string;
  blackCounter: number | null;
  colorCounter: number | null;
  pageCount: number;
  collectedAmount: number | null;
  settlementId: string | null;
  settlementNumber: string | null;
  machineLabel: string | null;
};

export async function createCopierTest(input: {
  customerId: string;
  customerName: string;
  engineerId: string;
  machineId: string | null;
  pageCount: number;
  blackCounter: number | null;
  colorCounter: number | null;
  repairStatement: string | null;
  spareParts: string | null;
  collectedAmount: number | null;
  collectionNote: string | null;
  imageUrl: string | null;
  imagePublicId: string | null;
  notes: string | null;
  testDate: Date | null;
  actorId: string;
  client?: typeof prisma;
}): Promise<CopierTestCreated> {
  const runOn = async (tx: AuditTx): Promise<CopierTestCreated> => {
    const test = (await tx.copierTest.create({
      data: {
        customerId: input.customerId,
        engineerId: input.engineerId,
        machineId: input.machineId ?? undefined,
        pageCount: input.pageCount,
        blackCounter: input.blackCounter,
        colorCounter: input.colorCounter,
        repairStatement: input.repairStatement,
        spareParts: input.spareParts,
        collectedAmount: input.collectedAmount,
        collectionNote: input.collectionNote,
        imageUrl: input.imageUrl,
        imagePublicId: input.imagePublicId,
        notes: input.notes,
        testDate: input.testDate,
      },
      include: { machine: { select: { serialNumber: true, model: true } } },
    })) as unknown as {
      id: string;
      machineId: string | null;
      blackCounter: number | null;
      colorCounter: number | null;
      pageCount: number;
      collectedAmount: number | null;
      machine?: { serialNumber: string; model: string | null } | null;
    };

    try {
      await syncMachineMeterFromTest({
        testId: test.id,
        machineId: test.machineId,
        blackCounter: test.blackCounter,
        colorCounter: test.colorCounter,
        pageCount: test.pageCount,
        testDate: input.testDate ?? new Date(),
      });
    } catch {
      // Best effort, as before: a meter that cannot be synced must not lose the test.
    }

    let settlementId: string | null = null;
    let settlementNumber: string | null = null;
    if (input.collectedAmount != null) {
      const company =
        (await tx.company.findFirst({ where: { name: "اليكس كوبير" }, select: { id: true } })) ??
        (await tx.company.findFirst({ select: { id: true } }));
      if (company) {
        const settlementNumberValue = await nextDocumentNumber(
          tx,
          "SETTLEMENT",
          input.testDate ?? new Date(),
        );
        const settlement = await tx.settlement.create({
          data: {
            companyId: company.id,
            customerId: input.customerId,
            engineerId: input.engineerId,
            amount: input.collectedAmount,
            paymentMethod: "CASH",
            reason: (
              input.collectionNote ||
              input.repairStatement ||
              `اختبار ماكينة ${input.customerName}`
            ).slice(0, 500),
            direction: "ADDITION",
            status: "INITIAL",
            collectedBy: input.actorId,
            settlementNumber: settlementNumberValue,
            copierTestId: test.id,
            createdAt: input.testDate ?? undefined,
          },
          select: { id: true, settlementNumber: true },
        });
        settlementId = settlement.id;
        settlementNumber = settlement.settlementNumber;
      }
    }

    return {
      id: test.id,
      blackCounter: test.blackCounter ?? null,
      colorCounter: test.colorCounter ?? null,
      pageCount: Number(test.pageCount ?? 0),
      collectedAmount: test.collectedAmount ?? null,
      settlementId,
      settlementNumber,
      machineLabel: test.machine
        ? `${test.machine.serialNumber}${test.machine.model ? ` — ${test.machine.model}` : ""}`
        : null,
    };
  };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });
}
