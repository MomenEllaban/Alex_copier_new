import { describe, expect, it } from "vitest";
import { groupBatchRows, BATCH_LINE_FIELD, BATCH_REFERENCE_FIELD } from "@/lib/audit-batch-group";

/**
 * الدفعة في السجل: سطر واحد بسطوره، مش N سطر شبه بعض.
 *
 * Reversing a batch removes one expense per line and logs each removal. The
 * reader did one thing, so the log must read as one thing — the reference, then
 * the lines it took.
 */
const row = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  entity: "Expense",
  action: "DELETE",
  batchId: "batch-1",
  changes: [
    { field: "description", label: "البيان", from: "", to: `مصروف ${id}` },
    { field: "amount", label: "المبلغ", from: "", to: "2500" },
  ],
  ...overrides,
});

describe("a batch shows as one log line with its lines", () => {
  it("folds the batch's rows into one", () => {
    const grouped = groupBatchRows([row("e1"), row("e2"), row("e3")]);
    expect(grouped).toHaveLength(1);
    const fields = (grouped[0].changes ?? []).map((change) => change.field);
    expect(fields[0]).toBe(BATCH_REFERENCE_FIELD);
    expect(fields.filter((field) => field.startsWith(BATCH_LINE_FIELD))).toHaveLength(3);
    expect(grouped[0].changes?.[0].to).toBe("batch-1");
    expect(grouped[0].changes?.[1].to).toBe("مصروف e1 — 2500");
  });

  it("leaves everything that is not a batch line alone", () => {
    const single = { id: "x1", entity: "Expense", action: "DELETE", changes: [], batchId: null };
    const other = { id: "x2", entity: "Customer", action: "DELETE", changes: [], batchId: "batch-9" };
    const grouped = groupBatchRows([row("e1"), single, other, row("e2")]);
    expect(grouped.map((entry) => entry.id)).toEqual(["e1", "x1", "x2"]);
  });

  it("keeps two different batches apart", () => {
    const grouped = groupBatchRows([row("e1"), row("f1", { batchId: "batch-2" })]);
    expect(grouped).toHaveLength(2);
    expect(grouped.map((entry) => entry.changes?.[0].to)).toEqual(["batch-1", "batch-2"]);
  });
});
