import { prisma } from "@/lib/prisma";
import { syncMachineMeterFromTest } from "@/lib/copier-test-meter";
import { AccountingError } from "@/lib/accounting/journal";

const TEST_INCLUDE = {
  engineer: { select: { id: true, name: true } },
  machine: { select: { id: true, serialNumber: true, model: true } },
} as const;

/**
 * Save an edit to a machine test.
 *
 * Editing the counters is not just a row change: the machine's own meter follows
 * the test, so the machine card and the test agree about what the copier read. The
 * validation stays in the route; the write lives here so the window can run it
 * inside a transaction it throws away.
 */
export type CopierTestUpdated = {
  id: string;
  blackCounter: number | null;
  colorCounter: number | null;
  pageCount: number;
  collectedAmount: number | null;
  machineLabel: string | null;
  meterSynced: boolean;
};

export async function updateCopierTest(input: {
  id: string;
  updateData: Record<string, unknown>;
  machineId: string | null;
  /** What the test held before the edit, so the settlement follows a real change. */
  before?: { collectedAmount: number | null };
  client?: typeof prisma;
}): Promise<CopierTestUpdated> {
  const db = (input.client ?? prisma) as typeof prisma;

  // The money the test recorded lives in a settlement. Changing the amount here has
  // to move that settlement with it, or the queue and the test stop agreeing — and
  // once the accountant has processed it, the test may not change the figure behind
  // his back at all.
  const amountChanged =
    "collectedAmount" in input.updateData &&
    Math.round(Number(input.updateData.collectedAmount ?? 0) * 100) / 100 !==
      Math.round(Number(input.before?.collectedAmount ?? 0) * 100) / 100;

  // A narrow client (a preview double, a test double) may not carry the settlement
  // delegate at all; in the app it always does.
  const settlements = (
    db as unknown as {
      settlement?: { findFirst?: unknown; update?: unknown };
    }
  ).settlement;
  const canFollowSettlement =
    typeof settlements?.findFirst === "function" && typeof settlements?.update === "function";

  if (amountChanged && canFollowSettlement) {
    const settlement = await db.settlement.findFirst({
      where: { copierTestId: input.id },
      select: { id: true, status: true },
    });
    if (settlement) {
      if (settlement.status !== "INITIAL") {
        throw new AccountingError(
          "التسوية اتعملت خلاص — عدّل التسوية الأول أو سيب المبلغ زى ما هو",
          "SETTLEMENT_ALREADY_PROCESSED",
          409,
        );
      }
      await db.settlement.update({
        where: { id: settlement.id },
        data: { amount: Number(input.updateData.collectedAmount ?? 0) },
      });
    }
  }

  const test = (await db.copierTest.update({
    where: { id: input.id },
    data: input.updateData as never,
    include: TEST_INCLUDE,
  })) as unknown as {
    id: string;
    blackCounter: number | null;
    colorCounter: number | null;
    pageCount: number;
    collectedAmount: number | null;
    machineId: string | null;
    machine?: { serialNumber: string; model: string | null } | null;
  };

  let meterSynced = false;
  try {
    await syncMachineMeterFromTest({
      testId: test.id,
      machineId: test.machineId,
      blackCounter: test.blackCounter,
      colorCounter: test.colorCounter,
      pageCount: test.pageCount,
      testDate: new Date(),
    });
    meterSynced = Boolean(test.machineId);
  } catch {
    // The meter sync is best effort, exactly as it was in the route.
  }

  return {
    id: test.id,
    blackCounter: test.blackCounter ?? null,
    colorCounter: test.colorCounter ?? null,
    pageCount: Number(test.pageCount ?? 0),
    collectedAmount: test.collectedAmount ?? null,
    machineLabel: test.machine
      ? `${test.machine.serialNumber}${test.machine.model ? ` — ${test.machine.model}` : ""}`
      : null,
    meterSynced,
  };
}
