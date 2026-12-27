-- The owner's rule for this release: the insurance and tax switches stay closed
-- and every figure behind them stays zero, so no deduction can reach a payslip
-- by default or by accident.
--
-- Two halves:
--   1. the column defaults, so a row created by any path (a seed, a script, a
--      future route) starts closed and zero instead of at 11% / 18.75%;
--   2. the rows that already exist with their switch closed — their figures go
--      to zero too. A company that has the switch on is left untouched: it is
--      using the numbers, and changing them would change a payslip.

ALTER TABLE "HrSetting" ALTER COLUMN "insuranceEnabled" SET DEFAULT false;
ALTER TABLE "HrSetting" ALTER COLUMN "insuranceEmployeeRate" SET DEFAULT 0;
ALTER TABLE "HrSetting" ALTER COLUMN "insuranceCompanyRate" SET DEFAULT 0;
ALTER TABLE "HrSetting" ALTER COLUMN "insuranceMinSalary" SET DEFAULT 0;
ALTER TABLE "HrSetting" ALTER COLUMN "insuranceMaxSalary" SET DEFAULT 0;
ALTER TABLE "HrSetting" ALTER COLUMN "taxPersonalExemption" SET DEFAULT 0;

UPDATE "HrSetting"
SET "insuranceEmployeeRate" = 0,
    "insuranceCompanyRate" = 0,
    "insuranceMinSalary" = 0,
    "insuranceMaxSalary" = 0
WHERE "insuranceEnabled" = false;

UPDATE "HrSetting"
SET "taxPersonalExemption" = 0,
    "taxBrackets" = '[]'::jsonb
WHERE "taxEnabled" = false;
