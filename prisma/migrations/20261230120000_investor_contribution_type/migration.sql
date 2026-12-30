-- How an investor's capital was recorded: "CASH" (a receipt voucher put it in a
-- treasury) or "OPENING" (opening balances against what the company owes the
-- investor, with no treasury movement). NULL on rows written before the choice
-- existed: their amount sits on the card with no posting of its own.
ALTER TABLE "Investor" ADD COLUMN "capitalContributionType" TEXT;

-- Rows whose capital still has a live receipt voucher in a treasury are cash
-- contributions, and say so. Everything else keeps NULL rather than a guess: an
-- amount with no receipt may be either old money or a record made by mistake.
UPDATE "Investor" i
SET "capitalContributionType" = 'CASH'
WHERE i."investedAmount" > 0
  AND EXISTS (
    SELECT 1
    FROM "TreasuryTransaction" t
    WHERE t."investorId" = i.id
      AND t."direction" = 'IN'
      AND t."voucherType" = 'RECEIPT'
      AND t."status" = 'POSTED'
      AND t."reversedTransactionId" IS NULL
  );
