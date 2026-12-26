-- The change log reads ApprovalLog by entityId on every page load, to carry the
-- approver's note onto the row it belongs to. The table grows with every
-- approval and had no index at all, so that read was a sequential scan.
--
-- entityId + createdAt, not entityId alone: the note is placed by time on the
-- row that records the same moment, so the lookup orders by it too.
CREATE INDEX "ApprovalLog_entityId_createdAt_idx" ON "ApprovalLog"("entityId", "createdAt");
