-- The settlement a machine test collected, so an edit can follow a pending one and
-- refuse the field once it is processed. Additive and nullable: existing rows keep
-- no link, and nothing is rewritten or defaulted.
ALTER TABLE "Settlement" ADD COLUMN "copierTestId" TEXT;

CREATE UNIQUE INDEX "Settlement_copierTestId_key" ON "Settlement"("copierTestId");

ALTER TABLE "Settlement"
  ADD CONSTRAINT "Settlement_copierTestId_fkey"
  FOREIGN KEY ("copierTestId") REFERENCES "CopierTest"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
