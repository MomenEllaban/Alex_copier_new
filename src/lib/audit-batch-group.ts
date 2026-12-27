/**
 * دفعة مصروفات واحدة في سجل التغييرات: سطر واحد بسطوره.
 *
 * Reversing a batch removes one expense per line, and each removal is its own
 * logged fact — but the accountant did one thing. The log showed N rows that
 * looked like N unrelated deletions; the reference was buried in each row. This
 * folds them into one row that names the batch and lists its lines, so the log
 * reads like the operation that happened.
 */
export type BatchGroupableRow = {
  id: string;
  entity: string;
  action: string;
  changes?: Array<{ field: string; label: string; from: string; to: string }>;
  batchId?: string | null;
  [key: string]: unknown;
};

export const BATCH_REFERENCE_FIELD = "batchReference";
export const BATCH_LINE_FIELD = "batchLine";

/** True when the row is one expense removed as part of a batch. */
function isBatchLine(row: BatchGroupableRow): row is BatchGroupableRow & { batchId: string } {
  return row.entity === "Expense" && row.action === "DELETE" && typeof row.batchId === "string" && row.batchId.length > 0;
}

/** The line as the reader sees it: what was removed and how much. */
function lineText(row: BatchGroupableRow): string {
  const change = (field: string) =>
    row.changes?.find((entry) => entry.field === field)?.to ?? "";
  const description = change("description");
  const amount = change("amount");
  return [description, amount].filter(Boolean).join(" — ") || row.id;
}

export function groupBatchRows<T extends BatchGroupableRow>(rows: T[]): T[] {
  const batches = new Map<string, T[]>();
  for (const row of rows) {
    if (!isBatchLine(row)) continue;
    const list = batches.get(row.batchId) ?? [];
    list.push(row);
    batches.set(row.batchId, list);
  }

  const emitted = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (!isBatchLine(row)) {
      out.push(row);
      continue;
    }
    if (emitted.has(row.batchId)) continue;
    emitted.add(row.batchId);
    const lines = batches.get(row.batchId) ?? [row];
    // One save is one row: the reference, then a line per expense it removed.
    out.push({
      ...row,
      changes: [
        { field: BATCH_REFERENCE_FIELD, label: "مرجع الدفعة", from: "", to: row.batchId },
        ...lines.map((line, index) => ({
          field: `${BATCH_LINE_FIELD}-${index + 1}`,
          label: `سطر ${index + 1}`,
          from: "",
          to: lineText(line),
        })),
      ],
      batchLines: lines.length,
    } as T);
  }
  return out;
}
