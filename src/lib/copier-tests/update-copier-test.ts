import { prisma } from "@/lib/prisma";
import { syncMachineMeterFromTest } from "@/lib/copier-test-meter";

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
  client?: typeof prisma;
}): Promise<CopierTestUpdated> {
  const db = (input.client ?? prisma) as typeof prisma;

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
