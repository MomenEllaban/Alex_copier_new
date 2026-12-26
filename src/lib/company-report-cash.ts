/**
 * The cash report's lines must add up to the treasury's totals.
 *
 * Every line on the cash position is a named category of voucher: settlements,
 * customer receipts, transfers, expenses, supplier payments, salaries, advances,
 * loans, other payments. A voucher in a category nobody enumerated — a WORKSHOP
 * voucher, an EMPLOYEE voucher with no payment kind — was counted by none of
 * them and therefore left the total.
 *
 * On company3 for 01–26/12 that showed 512,109 in and 511,609 out beside a
 * treasury that moved 512,109 both ways, and reported a net of 500 where the
 * cash netted to zero. The 500 was real spend, silently missing.
 *
 * So the totals come from the treasury itself and the categories are lines
 * inside them; the remainder is a line of its own rather than a hole.
 */
const round2 = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

export interface CashClassification {
  /** The sum of every named category, in and out. */
  classifiedIn: number;
  classifiedOut: number;
  /** What the box actually took in and paid out. */
  totalIn: number;
  totalOut: number;
}

export function cashRemainders({ classifiedIn, classifiedOut, totalIn, totalOut }: CashClassification) {
  return {
    otherCashIn: round2(totalIn - classifiedIn),
    otherCashOut: round2(totalOut - classifiedOut),
  };
}

/** True when the lines and their remainder reconstruct the totals exactly. */
export function cashLinesAddUp({ classifiedIn, classifiedOut, totalIn, totalOut }: CashClassification): boolean {
  const { otherCashIn, otherCashOut } = cashRemainders({ classifiedIn, classifiedOut, totalIn, totalOut });
  return round2(classifiedIn + otherCashIn) === round2(totalIn) && round2(classifiedOut + otherCashOut) === round2(totalOut);
}
