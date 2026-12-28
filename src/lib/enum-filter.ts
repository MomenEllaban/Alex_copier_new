/**
 * Query-string and body values arrive as plain `string`, but Prisma's generated
 * filters want the specific generated enum. Casting with `as` would let a typo
 * (`?status=PAIDY`) reach the database and silently match nothing, so the value
 * is checked against the real member list instead.
 *
 * Returns `undefined` for anything unrecognised, which is what the optional
 * Prisma filter fields expect for "no filter given".
 */
export function enumFilter<T extends string>(
  value: string | null | undefined,
  allowed: readonly T[]
): T | undefined {
  if (!value) return undefined;
  return (allowed as readonly string[]).includes(value) ? (value as T) : undefined;
}

/** A query value that is not one of the column's members. */
export interface InvalidEnum {
  field: string;
  value: string;
  allowed: readonly string[];
}

/**
 * A query-string enum for a list screen, kept apart from "no filter given".
 *
 * `enumFilter` reads an unrecognised value as "no filter", which suits a body
 * but not a list: an accountant who filtered to «موافق عليه» and got every row
 * back would trust the wrong paper. A list route uses this instead and answers
 * 400, so the mistake is named in the link that carried it — Prisma would
 * otherwise refuse the unknown member with a validation error, and a 500 in the
 * error inbox reads to the accountant as «السيستم وقع».
 *
 * «الكل» is the screen's own word for "no filter" and adds no clause.
 */
export function enumParam<T extends string>(
  field: string,
  value: string | null | undefined,
  allowed: readonly T[]
): { value: T | undefined; invalid: InvalidEnum | null } {
  const raw = (value ?? "").trim();
  if (!raw || raw.toUpperCase() === "ALL") return { value: undefined, invalid: null };
  const members = allowed as readonly string[];
  const match = members.find((entry) => entry === raw) ?? members.find((entry) => entry.toUpperCase() === raw.toUpperCase());
  return match
    ? { value: match as T, invalid: null }
    : { value: undefined, invalid: { field, value: raw, allowed } };
}
