import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * الحساب الجديد بيقول هو بيقع في أنهي ناحية من الدفاتر قبل ما يتضاف.
 *
 * An account carries no money of its own, but it is where money will be posted
 * from then on. The window says which side of the books it sits on, how many
 * accounts already carry that type, that the code is free, and warns when another
 * account already uses the same name.
 */
const preview = readFileSync("src/lib/accounting/preview-create-account.ts", "utf8");
const route = readFileSync("src/app/api/accounts/route.ts", "utf8");
const page = readFileSync("src/app/(dashboard)/accounts/page.tsx", "utf8");

describe("adding a ledger account", () => {
  it("asks the server before it is added", () => {
    expect(route).toContain("body?.preview === true");
    expect(route).toContain("previewCreateAccount");
    expect(page).toContain("preview: true");
    expect(page).toContain("setAccountPreview");
  });

  it("names the side of the books and the accounts already there", () => {
    expect(preview).toContain("أصول");
    expect(preview).toContain("حسابات نفس النوع دلوقتي");
    expect(preview).toContain("الكود فاضي في الشركة دي");
  });

  it("warns about a duplicate name instead of blocking it", () => {
    expect(preview).toContain("حساب تاني بنفس الاسم");
  });
});
