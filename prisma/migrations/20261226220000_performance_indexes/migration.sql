-- Indexes for the reads the screens make on every page load.
--
-- Sizes on the production branch when this was written (26 December 2026):
--   JournalEntryItem   3 rows
--   SalesOrder         0 rows
--   Supplier           8 rows
-- so each CREATE INDEX below is a few milliseconds and safe inside the deploy
-- build. Those sizes must be re-checked before any future index batch: at a
-- million journal lines the same statements need CONCURRENTLY, outside the
-- build, with the lock waited on deliberately.

-- Every account balance and the trial balance group by accountId, and deleting
-- an entry reads its lines by journalEntryId. Neither was indexed.
CREATE INDEX "JournalEntryItem_accountId_idx" ON "JournalEntryItem"("accountId");
CREATE INDEX "JournalEntryItem_journalEntryId_idx" ON "JournalEntryItem"("journalEntryId");

-- The invoice list filters by company and a date range and sorts by the date.
CREATE INDEX "SalesOrder_companyId_orderDate_idx" ON "SalesOrder"("companyId", "orderDate");

-- The suppliers list filters by company; the table had no index at all.
CREATE INDEX "Supplier_companyId_idx" ON "Supplier"("companyId");
