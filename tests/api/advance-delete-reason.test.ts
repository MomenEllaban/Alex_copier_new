import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const db: Record<string, any> = {
    $transaction: vi.fn(),
    employeeAdvance: { findUnique: vi.fn(), delete: vi.fn() },
  };
  return { db };
});

vi.mock("@/lib/prisma", () => ({ prisma: mocks.db }));

import { deleteAdvance } from "@/lib/services/hr/loan-advance-service";

describe("deleting an advance takes a reason (T9)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("refuses before touching the database when no reason is given", async () => {
    await expect(deleteAdvance("adv1", "u1")).rejects.toThrow(/سبب حذف السلفة/);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("refuses a reason that is only spaces", async () => {
    await expect(deleteAdvance("adv1", "u1", "   ")).rejects.toThrow(/سبب حذف السلفة/);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });
});
