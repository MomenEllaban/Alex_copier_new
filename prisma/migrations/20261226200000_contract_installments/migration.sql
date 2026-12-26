-- مستحقات عقد الإيجار الآجل (T15 decision 2).
--
-- A deferred rent contract recognised nothing until money came in, so the
-- customer owed a whole year and his balance read zero. The contract's value is
-- now recognised on the day it starts and falls due over its billing cycles;
-- this table is that schedule. It holds dates and amounts only — what was paid
-- is read from the receipts collected against the contract, so the schedule and
-- the treasury can never tell two different stories.
CREATE TABLE "ContractInstallment" (
    "id" TEXT NOT NULL,
    "contractId" TEXT NOT NULL,
    "companyId" TEXT,
    "sequence" INTEGER NOT NULL,
    "dueDate" TIMESTAMP(3) NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContractInstallment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContractInstallment_contractId_sequence_key" ON "ContractInstallment"("contractId", "sequence");
CREATE INDEX "ContractInstallment_companyId_dueDate_idx" ON "ContractInstallment"("companyId", "dueDate");

ALTER TABLE "ContractInstallment" ADD CONSTRAINT "ContractInstallment_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContractInstallment" ADD CONSTRAINT "ContractInstallment_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE SET NULL ON UPDATE CASCADE;
