/**
 * The customer row the system owns.
 *
 * A cash sale still posts to it, and the pickers still offer it, but it is not a
 * customer an accountant manages: it carries no company and no balance, so the
 * list showed it as a phantom row reading 0 ج.م and its counters counted it.
 *
 * The exclusion has to be written for SQL, not for how it reads. `code` is
 * nullable and nothing sets it on an ordinary customer, so
 *
 *   NOT (code = 'CASH-000' OR id = 'cash-system-customer')
 *
 * is `NOT (NULL OR FALSE)` = NULL for every real customer, and Prisma's `not`
 * does not return NULL rows: the list, its total, the tab counters, the money
 * aggregates and the export all came back empty. Verified on the test branch:
 * that shape returned 0 rows against 8 real customers with a null code.
 *
 * So the id is checked on its own (it is never null) and the code check carries
 * an explicit null branch.
 */
export const NOT_SYSTEM_CUSTOMER = {
  AND: [
    { id: { not: "cash-system-customer" } },
    { OR: [{ code: { not: "CASH-000" } }, { code: { equals: null } }] },
  ],
} satisfies import("@/generated/prisma/client").Prisma.CustomerWhereInput;
