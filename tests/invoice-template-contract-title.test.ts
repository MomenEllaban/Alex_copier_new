import { describe, expect, it } from "vitest";
import { generateInvoiceHtml } from "@/lib/invoice-template";

const base = {
  id: "c1",
  referenceNumber: "CT-2026-0001",
  date: "2026-12-26T00:00:00.000Z",
  companyName: "شركة القطاعي",
  counterpartyName: "شركة النور",
  items: [{ name: "عقد", quantity: 1, unitPrice: 1000, discount: 0 }],
  subtotal: 1000,
  discount: 0,
  taxRate: 0,
  taxAmount: 0,
  total: 1000,
};

describe("a contract printed title follows its type (T5)", () => {
  it("prints a rental contract as a rental contract, not a maintenance one", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "RENTAL" } as never);
    expect(html).toContain("عقد إيجار");
    expect(html).not.toContain("عقد صيانة");
  });

  it("prints maintenance and parts under its own name", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "MAINTENANCE_AND_PARTS" } as never);
    expect(html).toContain("عقد صيانة وقطع غيار");
  });

  it("keeps the generic label when the type is unknown", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "SOMETHING_NEW" } as never);
    expect(html).toContain("عقد صيانة");
  });
});

describe("a contract invoice and receipt are their own documents (T5)", () => {
  it("titles a contract receipt as a collection receipt, not a contract", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "RENTAL", documentKind: "receipt" } as never);
    expect(html).toContain("إيصال تحصيل — عقد إيجار");
  });

  it("titles a contract invoice as an invoice", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "RENTAL", documentKind: "invoice" } as never);
    expect(html).toContain("فاتورة — عقد إيجار");
  });

  it("leaves the contract sheet itself without a prefix", () => {
    const html = generateInvoiceHtml({ ...base, type: "contract", subType: "RENTAL" } as never);
    expect(html).toContain("عقد إيجار");
    expect(html).not.toContain("إيصال تحصيل");
    expect(html).not.toContain("فاتورة — ");
  });
});
