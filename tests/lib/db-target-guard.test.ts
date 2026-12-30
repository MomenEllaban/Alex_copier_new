import { afterEach, describe, expect, it } from "vitest";
import { assertLocalDbTarget, isProductionDbUrl } from "@/lib/db-target-guard";

const PRODUCTION =
  "postgresql://neondb_owner:pw@ep-weathered-haze-bhz7i3xc-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require";
const TEST_BRANCH =
  "postgresql://neondb_owner:pw@ep-shiny-hall-bhpc5att-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require";

/**
 * The repo's `.env` carried the production connection string, so a script run
 * from the folder — or a local build, whose first step is `prisma migrate
 * deploy` — wrote the client's real data while the operator believed they were
 * on the test copy. The guard refuses that locally and stays out of the way on
 * Vercel, where NODE_ENV is production.
 */
describe("a local process pointed at the production database", () => {
  afterEach(() => {
    delete process.env.PRODUCTION_DB_HOSTS;
  });

  it("stops with the fix in the message", () => {
    expect(() => assertLocalDbTarget(PRODUCTION, { NODE_ENV: "test" })).toThrow(/داتابيز الإنتاج/);
    expect(() => assertLocalDbTarget(PRODUCTION, { NODE_ENV: "test" })).toThrow(/br-dark-shape-bh8tbe9f/);
  });

  it("stops when NODE_ENV is not set at all, as a plain tsx script runs", () => {
    expect(() => assertLocalDbTarget(PRODUCTION, {})).toThrow(/داتابيز الإنتاج/);
  });

  it("lets the deployed app through", () => {
    expect(() => assertLocalDbTarget(PRODUCTION, { NODE_ENV: "production" })).not.toThrow();
  });

  it("lets a deliberate local run through when it says so", () => {
    expect(() => assertLocalDbTarget(PRODUCTION, { NODE_ENV: "test", ALLOW_PRODUCTION_DB: "yes" })).not.toThrow();
  });

  it("says nothing about the test branch", () => {
    expect(() => assertLocalDbTarget(TEST_BRANCH, { NODE_ENV: "test" })).not.toThrow();
    expect(isProductionDbUrl(TEST_BRANCH)).toBe(false);
  });

  it("follows a new production endpoint when one is declared", () => {
    process.env.PRODUCTION_DB_HOSTS = "ep-new-endpoint-abc123-pooler.c-10.eu-central-1.aws.neon.tech";
    expect(() =>
      assertLocalDbTarget(
        "postgresql://u:p@ep-new-endpoint-abc123-pooler.c-10.eu-central-1.aws.neon.tech/neondb?sslmode=require",
        { NODE_ENV: "test" },
      ),
    ).toThrow(/داتابيز الإنتاج/);
  });

  it("does not crash on a connection string it cannot read", () => {
    expect(isProductionDbUrl("not a url")).toBe(false);
    expect(() => assertLocalDbTarget("not a url", { NODE_ENV: "test" })).not.toThrow();
    expect(() => assertLocalDbTarget(undefined, { NODE_ENV: "test" })).not.toThrow();
  });
});
