import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { countLeaveDays, createLeaveRequest, LeaveRequestError } from "@/lib/hr/create-leave";

/**
 * كتابة طلب الإجازة: مكان واحد للقواعد.
 *
 * The route wrote the request and the window that asks first re-decided the
 * period, the day count and the overlap on its own. Two implementations of the
 * same rules means the window can promise a request the save refuses — so both
 * call this, and the preview runs it in a transaction it throws away.
 */
function fakeClient(existing: { id: string } | null) {
  const created: Record<string, unknown>[] = [];
  return {
    created,
    client: {
      leaveRequest: {
        findFirst: async () => existing,
        create: async (args: { data: Record<string, unknown> }) => {
          created.push(args.data);
          return { id: "lv1", ...args.data, Employee: { id: "e1", fullName: "Ali", fullNameAr: null, userId: null } };
        },
      },
    },
  };
}

const start = new Date("2026-01-01T00:00:00.000Z");
const end = new Date("2026-01-03T00:00:00.000Z");

describe("creating a leave request", () => {
  it("counts both ends of the period", () => {
    expect(countLeaveDays(start, end)).toBe(3);
    expect(countLeaveDays(start, start)).toBe(1);
  });

  it("writes the row with the day count the request books", async () => {
    const fake = fakeClient(null);
    const row = await createLeaveRequest({
      employeeId: "e1",
      category: "ANNUAL",
      startDate: start,
      endDate: end,
      reason: "سفر",
      client: fake.client as never,
    });
    expect(fake.created[0].daysCount).toBe(3);
    expect(fake.created[0].status).toBe("PENDING");
    expect(row.Employee.id).toBe("e1");
  });

  it("refuses a period that is already booked, and says which", async () => {
    const fake = fakeClient({ id: "old" });
    await expect(
      createLeaveRequest({ employeeId: "e1", startDate: start, endDate: end, client: fake.client as never }),
    ).rejects.toMatchObject({ code: "OVERLAPPING_LEAVE" });
    expect(fake.created).toHaveLength(0);
  });

  it("refuses an end before a start", async () => {
    const fake = fakeClient(null);
    await expect(
      createLeaveRequest({ employeeId: "e1", startDate: end, endDate: start, client: fake.client as never }),
    ).rejects.toBeInstanceOf(LeaveRequestError);
  });

  it("is the only place that writes the request", () => {
    const route = readFileSync("src/app/api/hr/leaves/route.ts", "utf8");
    expect(route).not.toContain("prisma.leaveRequest.create");
    expect(route).toContain("createLeaveRequest(");
  });

  it("is what the window before it runs", () => {
    const preview = readFileSync("src/lib/hr/preview-create-leave.ts", "utf8");
    expect(preview).toContain("previewInRollback");
    expect(preview).toContain("createLeaveRequest(");
    // The period and the day count come from the row, not from the form again.
    expect(preview).toContain("created.daysCount");
    expect(preview).toContain("created.startDate");
  });
});
