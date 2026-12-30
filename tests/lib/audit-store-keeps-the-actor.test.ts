import { describe, expect, it } from "vitest";
import {
  currentAuditActor,
  isExplicitlyAudited,
  markExplicitAudit,
  runWithAuditStore,
  setAuditActor,
  setAuditReason,
} from "@/lib/audit-context";

/**
 * A nested audit store keeps who is doing the work.
 *
 * The conversion script set the actor once, then wrapped every company in its
 * own store. That inner store started empty, so the fourteen reversals and the
 * fourteen opening entries it wrote landed with actorId, actorName and screen
 * all null — while the treasury's own voucher log named the accountant who
 * ordered the run. The change log answered «النظام» for work a person had asked
 * for, which is exactly what the log exists to prevent.
 */
describe("a nested audit store inherits the actor", () => {
  it("keeps the user and the screen the outer scope set", async () => {
    const seen = await runWithAuditStore(async () => {
      setAuditActor({ id: "u1", name: "عمرو صابر", role: "ACCOUNTANT", companyId: "company1", screen: "/treasury" });
      return runWithAuditStore(async () => currentAuditActor());
    });
    expect(seen).toMatchObject({ id: "u1", name: "عمرو صابر", role: "ACCOUNTANT", companyId: "company1", screen: "/treasury" });
  });

  it("keeps the reason the screen asked for", async () => {
    const seen = await runWithAuditStore(async () => {
      setAuditReason("تحويل مساهمة من نقدية إلى بدون خزينة");
      return runWithAuditStore(async () => currentAuditActor()?.reason);
    });
    expect(seen).toBe("تحويل مساهمة من نقدية إلى بدون خزينة");
  });

  it("starts its own claim list, so a nested scope still logs what it writes", async () => {
    const inner = await runWithAuditStore(async () => {
      markExplicitAudit(["TreasuryTransaction"]);
      return runWithAuditStore(async () => isExplicitlyAudited("TreasuryTransaction"));
    });
    expect(inner).toBe(false);
  });

  it("still gives a top-level caller an empty store when there is no outer scope", async () => {
    const seen = await runWithAuditStore(async () => currentAuditActor());
    expect(seen).toEqual({});
  });
});
