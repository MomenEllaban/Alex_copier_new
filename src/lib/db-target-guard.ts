/**
 * A local process must not reach the client's real database by accident.
 *
 * The repo's `.env` carried the production connection string, so a script run
 * from the folder — or a local `next build`, whose first step is
 * `prisma migrate deploy` — migrated and wrote the client's real data while
 * whoever ran it believed they were on the test copy. The `.env` now points at
 * the test branch; this guard is the second line, for the day someone pastes a
 * production URL back in.
 *
 * It stays out of the way of the deployed app: Vercel runs with
 * NODE_ENV=production, and the guard only refuses a *local* process. A
 * deliberate local run against production is still possible, but it has to say
 * so out loud with ALLOW_PRODUCTION_DB=yes.
 */
const DEFAULT_PRODUCTION_HOSTS = [
  // The production branch's pooled and direct endpoints (Neon project
  // dawn-dream-94927992, branch br-noisy-resonance-bhz2uxno).
  "ep-weathered-haze-bhz7i3xc-pooler.c-10.eu-central-1.aws.neon.tech",
  "ep-weathered-haze-bhz7i3xc.c-10.eu-central-1.aws.neon.tech",
];

/** Production hosts, plus any a future endpoint change adds by env. */
export function productionDbHosts(): string[] {
  const extra = (process.env.PRODUCTION_DB_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  return [...DEFAULT_PRODUCTION_HOSTS, ...extra];
}

export function isProductionDbUrl(url: string | undefined | null): boolean {
  if (!url) return false;
  try {
    return productionDbHosts().includes(new URL(url).hostname.toLowerCase());
  } catch {
    // A URL the parser cannot read is not the production database; the driver
    // will refuse it with its own message.
    return false;
  }
}

/**
 * Stops a local process pointed at the production database.
 *
 * Throws with the fix in the message, so the reader does not have to go looking
 * for what the connection string should be.
 */
export function assertLocalDbTarget(
  url: string | undefined | null = process.env.DATABASE_URL,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (env.NODE_ENV === "production") return;
  if (env.ALLOW_PRODUCTION_DB === "yes") return;
  if (!isProductionDbUrl(url)) return;
  throw new Error(
    [
      "DATABASE_URL بيشاور على داتابيز الإنتاج الحقيقية، والشغل ده محلى مش على السيرفر — اتوقف قبل ما يكتب أى حاجة.",
      "استخدم اتصال فرع التست (br-dark-shape-bh8tbe9f) فى .env، أو لو قاصد تشتغل على الإنتاج عن قصد حط ALLOW_PRODUCTION_DB=yes.",
    ].join("\n"),
  );
}
