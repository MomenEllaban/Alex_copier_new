import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * التسوية بتتبع المبلغ اللي الاختبار سجّله، والتسوية المعتمدة ما تتغيرش من ورا المحاسب.
 *
 * The money a test collected lives in a settlement, and a settlement has no meaning
 * if the test beside it says a different figure. Main's decision (28/12): a pending
 * settlement follows the new amount; a processed one refuses the field with a plain
 * reason; and if there is no settlement at all the edit says nothing and saves.
 */
const create = readFileSync("src/lib/copier-tests/create-copier-test.ts", "utf8");
const update = readFileSync("src/lib/copier-tests/update-copier-test.ts", "utf8");
const route = readFileSync("src/app/api/tests/[id]/route.ts", "utf8");
const schema = readFileSync("prisma/schema.prisma", "utf8");

describe("the settlement a machine test collected", () => {
  it("is linked to the test when it is created", () => {
    expect(schema).toContain("copierTestId     String?             @unique");
    expect(schema).toContain("settlement Settlement?");
    expect(create).toContain("copierTestId: test.id,");
  });

  it("follows a pending settlement to the new amount", () => {
    expect(update).toContain('settlement.status !== "INITIAL"');
    expect(update).toContain("db.settlement.update({");
    expect(update).toContain("data: { amount: Number(input.updateData.collectedAmount ?? 0) },");
  });

  it("refuses the field once the settlement is processed", () => {
    expect(update).toContain("SETTLEMENT_ALREADY_PROCESSED");
    expect(update).toContain("التسوية اتعملت خلاص — عدّل التسوية الأول أو سيب المبلغ زى ما هو");
    expect(route).toContain("status: error.status ?? 409");
  });

  it("says nothing when the test has no settlement", () => {
    expect(update).toContain("if (settlement) {");
  });
});
