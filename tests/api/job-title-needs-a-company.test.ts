import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * إضافة مسمى وظيفي مستحيلة قبل كده.
 *
 * The dialog had no company field and the API refuses a job title without a
 * companyId — answering with «بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع
 * الحقول المشار إليها» on a form where there was no such field to look at.
 *
 * Now the dialog asks for the company, and the API names the field it is missing
 * instead of pointing at the whole form.
 */
const db = vi.hoisted(() => ({
  jobTitle: { findMany: vi.fn(), create: vi.fn() },
  department: { findFirst: vi.fn() },
  requirePageAccess: vi.fn(),
  requireAction: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { jobTitle: db.jobTitle, department: db.department },
}));
vi.mock("@/lib/auth-helpers", () => ({
  requireAuth: async () => actor,
  requirePageAccess: db.requirePageAccess,
  requireAction: db.requireAction,
  requireAnyAction: db.requireAction,
}));

import { POST } from "@/app/api/hr/job-titles/route";

const actor = { id: "u1", role: "GENERAL_MANAGER", companyId: null };

const post = (body: unknown) =>
  POST(
    new Request("http://localhost/api/hr/job-titles", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

describe("adding a job title", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.requireAction.mockResolvedValue(actor);
    db.jobTitle.create.mockResolvedValue({ id: "jt1" });
    db.department.findFirst.mockResolvedValue(null);
  });

  it("names the company when the company is what is missing", async () => {
    const res = await post({ code: "JT-1", title: "فني" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string; field?: string; error?: string };
    expect(body.code).toBe("COMPANY_REQUIRED");
    expect(body.field).toBe("companyId");
    expect(body.error).toContain("الشركة");
  });

  it("names the title when the title is what is missing", async () => {
    const res = await post({ code: "JT-1", companyId: "co1" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code?: string; field?: string };
    expect(body.code).toBe("TITLE_REQUIRED");
    expect(body.field).toBe("title");
  });

  it("saves it once both are there", async () => {
    const res = await post({ code: "JT-1", title: "فني", companyId: "co1" });
    expect(res.status).toBe(201);
    expect(db.jobTitle.create).toHaveBeenCalledTimes(1);
    const data = (db.jobTitle.create.mock.calls[0][0] as { data: Record<string, unknown> }).data;
    expect(data.companyId).toBe("co1");
    expect(data.title).toBe("فني");
  });
});
