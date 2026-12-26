-- Who is actually covered.
--
-- The company policy already carries the insurance rates (11% / 18.75%, floor
-- 2,000, ceiling 12,600) and the tax exemption, but nothing said WHICH employee
-- is insured or taxable, so every payroll line came out with zero insurance and
-- zero tax. These two flags are per employee and default to false: the numbers
-- of every existing employee stay exactly as they are today, and the accountant
-- marks the covered people when the company activates insurance.
ALTER TABLE "Employee" ADD COLUMN "insuranceApplicable" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Employee" ADD COLUMN "taxApplicable" BOOLEAN NOT NULL DEFAULT false;
