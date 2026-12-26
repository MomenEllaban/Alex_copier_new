import { describe, expect, it } from "vitest";
import { customersForCompany } from "@/lib/customer-company-tabs";

describe("customersForCompany", () => {
  it("keeps the system cash-sale card in every company's picker", () => {
    const cash = { id: "cash1", name: "عميل سيستم نقدي", code: "CASH-000", companyId: null, ledgers: [] };
    const mine = { id: "c1", name: "شركة النور", companyId: "co1", ledgers: [{ companyId: "co1", balance: 0 }] };
    const other = { id: "c2", name: "شركة تانية", companyId: "co2", ledgers: [{ companyId: "co2", balance: 0 }] };

    expect(customersForCompany([cash, mine, other], "co1").map((c) => c.id)).toEqual(["cash1", "c1"]);
    expect(customersForCompany([cash, mine, other], "co2").map((c) => c.id)).toEqual(["cash1", "c2"]);
  });
});
