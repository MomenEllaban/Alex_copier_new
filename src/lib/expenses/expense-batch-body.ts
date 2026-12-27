/**
 * The body a several-line «مصروف» payout sends.
 *
 * The cash payment voucher's «مصروف» rows are the expenses screen's rows, and
 * the save is the expenses batch — so the body is built here once, and the
 * preview and the save both send it. A line with no amount is not a line: it is
 * dropped rather than sent as zero, which the server would refuse as a whole.
 */
export type ExpenseRowInput = {
  categoryId: string;
  description: string;
  amount: string | number;
};

export type ExpenseCategoryRef = { id: string; name: string };

export type ExpenseBatchBody = {
  companyId: string;
  treasuryId?: string;
  clientRequestId?: string;
  items: { categoryId: string | null; category: string; description: string; amount: number }[];
};

export function buildExpenseBatchBody(input: {
  companyId: string;
  treasuryId?: string | null;
  clientRequestId?: string | null;
  rows: ExpenseRowInput[];
  categories: ExpenseCategoryRef[];
}): ExpenseBatchBody {
  const byId = new Map(input.categories.map((category) => [category.id, category.name]));
  return {
    companyId: input.companyId,
    ...(input.treasuryId ? { treasuryId: input.treasuryId } : {}),
    ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
    items: input.rows
      .map((row) => ({
        categoryId: row.categoryId || null,
        category: row.categoryId ? byId.get(row.categoryId) ?? "" : "",
        description: row.description.trim(),
        amount: Math.round((Number(row.amount) || 0) * 100) / 100,
      }))
      .filter((item) => item.amount > 0 && item.description.length > 0),
  };
}

/** The rows' total, the number the voucher card shows. */
export function expenseRowsTotal(rows: ExpenseRowInput[]): number {
  return (
    Math.round(rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0) * 100) / 100
  );
}
