-- One save is one operation: every expense row it wrote carries the same batch id,
-- so print, reversal and the change log can work on the whole thing. Nullable: rows
-- written before this keep no batch, and a single expense needs none to be valid.
ALTER TABLE "Expense" ADD COLUMN "batchId" TEXT;
CREATE INDEX "Expense_batchId_idx" ON "Expense"("batchId");
