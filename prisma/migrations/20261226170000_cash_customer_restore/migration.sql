-- The cash-sale card is missing from production. The 20261221190000_cash_customer
-- migration is recorded as applied, and its column and unique index are there,
-- but no row carries CASH-000 — so the guide promised a card the pickers could
-- not show and every cash sale had to be booked on a real customer (T17).
-- Same protected row, same fixed id, re-inserted only when it is absent.
INSERT INTO "Customer" (
  "id", "code", "name", "customerType", "isActive", "creditLimit",
  "totalDebt", "remainingDebt", "createdAt", "updatedAt"
)
SELECT
  'cash-system-customer', 'CASH-000', 'عميل سيستم نقدي', 'INDIVIDUAL', true, 0,
  0, 0, now(), now()
WHERE NOT EXISTS (SELECT 1 FROM "Customer" WHERE "code" = 'CASH-000');
