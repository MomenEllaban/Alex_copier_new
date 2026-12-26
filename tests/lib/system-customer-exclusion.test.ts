import { describe, expect, it } from "vitest";
import { NOT_SYSTEM_CUSTOMER } from "@/lib/system-customer";

/**
 * The exclusion has to survive a null code — and this test runs everywhere.
 *
 * The database test (`tests/api/customers-list-keeps-null-code.test.ts`) is the
 * real proof, but it skips unless DATABASE_URL points at a local database, so on
 * its own it leaves the null-code regression unguarded in CI: someone could put
 * the broken shape back and every test would stay green.
 *
 * So this one evaluates the condition itself against the rows that matter, and
 * it evaluates it the way the database does — with three-valued logic. That is
 * the whole bug: `NOT (code = 'CASH-000' OR id = 'cash-system-customer')` is not
 * false for a customer whose code is NULL, it is NULL, and Prisma's `not` does
 * not return NULL rows. An evaluator that treats NULL as "not equal" would pass
 * the broken shape, so it must not.
 */

type Row = Record<string, unknown>;
type Truth = true | false | null;

/** SQL's AND: false wins, then unknown, then true. */
function and(values: Truth[]): Truth {
  if (values.some((value) => value === false)) return false;
  if (values.some((value) => value === null)) return null;
  return true;
}

/** SQL's OR: true wins, then unknown, then false. */
function or(values: Truth[]): Truth {
  if (values.some((value) => value === true)) return true;
  if (values.some((value) => value === null)) return null;
  return false;
}

/** SQL's NOT: unknown stays unknown. */
function not(value: Truth): Truth {
  return value === null ? null : !value;
}

/** Enough of Prisma's where language to evaluate this one condition. */
function evaluate(where: unknown, row: Row): Truth {
  if (where === null || typeof where !== "object") return true;
  const node = where as Record<string, unknown>;
  const results: Truth[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "AND") {
      results.push(and((Array.isArray(value) ? value : [value]).map((part) => evaluate(part, row))));
      continue;
    }
    if (key === "OR") {
      results.push(or((Array.isArray(value) ? value : [value]).map((part) => evaluate(part, row))));
      continue;
    }
    if (key === "NOT") {
      results.push(not(evaluate(value, row)));
      continue;
    }
    const actual = row[key] ?? null;
    if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      const condition = value as Record<string, unknown>;
      if ("equals" in condition) {
        const wanted = condition.equals ?? null;
        results.push(wanted === null ? (actual === null ? true : null) : actual === wanted);
        continue;
      }
      if ("not" in condition) {
        const wanted = condition.not ?? null;
        results.push(wanted === null ? (actual === null ? false : null) : actual === wanted ? false : true);
        continue;
      }
      continue;
    }
    // A bare literal compared to a NULL column is unknown, not false.
    results.push(actual === null ? null : actual === value);
  }
  return and(results);
}

/** A row is returned only when the condition is TRUE — unknown is not enough. */
const keeps = (row: Row) => evaluate(NOT_SYSTEM_CUSTOMER, row) === true;

describe("the system-customer exclusion keeps a null code", () => {
  it("keeps an ordinary customer whose code is null", () => {
    // The bug: `NOT (code = 'CASH-000' OR id = 'cash-system-customer')` is NULL
    // for this row, and Prisma does not return NULL rows. This is the assertion
    // that fails if that shape comes back.
    expect(keeps({ id: "c1", code: null })).toBe(true);
  });

  it("keeps an ordinary customer who does carry a code", () => {
    expect(keeps({ id: "c2", code: "CUST-7" })).toBe(true);
  });

  it("drops the row the system owns", () => {
    expect(keeps({ id: "cash-system-customer", code: null })).toBe(false);
  });

  it("drops any row carrying the system code", () => {
    expect(keeps({ id: "c3", code: "CASH-000" })).toBe(false);
  });
});
