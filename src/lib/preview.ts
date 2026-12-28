import { prisma } from "@/lib/prisma";
import { runInPreview } from "@/lib/preview-context";
import { withAuditTx } from "@/lib/audit-context";

/** Thrown to roll the preview's transaction back; it never leaves this module. */
class PreviewRollback extends Error {}

/**
 * Run a save for real, then throw it away.
 *
 * A preview has to show the same numbers the save will write, and the only way
 * to be sure of that is to run the save itself. This runs the caller's function
 * inside one transaction, keeps whatever it returned, and then rolls the whole
 * thing back — so the preview reads the service's own result (balances, journal
 * lines, created rows) while the database keeps nothing.
 *
 * A refusal the save would hit (a locked period, a missing account) is not
 * swallowed: it comes back as the error the screen shows, because that refusal is
 * the most useful thing a preview can tell someone. A treasury going below zero
 * is not a refusal any more (Momen, 27/12): the caller posts with the preview's
 * own confirmation and reports the shortfall as a warning line.
 */
/** A preview may not hold a user waiting: it gives up and says so instead. */
export const PREVIEW_TIMEOUT_MS = 15_000;

export async function previewInRollback<T>(
  run: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
  options: { timeout?: number; maxWait?: number } = {},
): Promise<T> {
  let captured: T | undefined;
  let refusal: unknown;
  let ran = false;

  try {
    await runInPreview(() =>
      prisma.$transaction(
        // The audit hook writes its row with the open transaction when it is told
        // about one, and with the base client otherwise. Without this the preview's
        // writes rolled back and their audit rows did not: the change log kept a
        // treasury, a receipt and a journal entry that never existed, on the one
        // screen the client uses to answer «مين عمل إيه». Same wrapper the money
        // routes use, so a preview's log rows disappear with the preview.
        (tx) =>
          withAuditTx(tx, async () => {
            try {
              captured = await run(tx);
              ran = true;
            } catch (error) {
              refusal = error;
            }
            throw new PreviewRollback();
          }),
        { timeout: options.timeout ?? PREVIEW_TIMEOUT_MS, maxWait: options.maxWait ?? 10_000 },
      ),
    );
  } catch (error) {
    if (!(error instanceof PreviewRollback)) throw error;
  }

  if (refusal) throw refusal;
  if (!ran) throw new Error("PREVIEW_DID_NOT_RUN");
  return captured as T;
}
