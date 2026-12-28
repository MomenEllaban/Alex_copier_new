import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * حذف طلب خدمة ما يمسحش شغل اتسجل.
 *
 * The delete removed the request, its faults AND its visits. A visit is the
 * engineer's own account of the work, and the engineer-performance report is built
 * from those rows, so a delete that erased them was destroying a record the system
 * keeps. Main's condition (28/12): a delete may only reach something that recorded
 * nothing. A request with a visit now refuses, and says to close it instead; one
 * with nothing on it deletes, says so in the dialog, and puts the machine back in
 * the warehouse when nothing else is open on it.
 */
const route = readFileSync("src/app/api/service-requests/[id]/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/service-requests/page.tsx", "utf8");
const ar = JSON.parse(readFileSync("src/i18n/ar.json", "utf8"));

describe("deleting a service request", () => {
  it("refuses a request that has a recorded visit", () => {
    expect(route).toContain('code: "HAS_VISITS"');
    expect(route).toContain("اقفله بدل ما تمسحه");
  });

  it("no longer deletes the visits", () => {
    expect(route).not.toContain("tx.visit.deleteMany");
  });

  it("puts the machine back when nothing else is open on it", () => {
    expect(route).toContain("currentStatus: \"IN_WAREHOUSE\"");
    expect(route).toContain("machineReturned");
  });

  it("says in the dialog that nothing recorded is affected", () => {
    expect(page).toContain('t("serviceRequests.deleteConsequenceNothingRecorded")');
    expect(ar.serviceRequests.deleteConsequenceNothingRecorded).toContain("مش هيأثر على أي قيد أو سجل");
  });
});
