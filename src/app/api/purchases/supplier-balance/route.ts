import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { getTreasuryPartyBalance } from "@/lib/treasury-party-balance";

/**
 * What we owe a supplier right now, for the purchase form.
 *
 * The form could already say what THIS order leaves unpaid, but not what the
 * supplier was owed before it — so an order that added 1,000 to a balance of
 * 711,000 looked like it changed nothing on his side. The figure is read from his
 * statement, not from `SupplierLedger.balance` (which is only his opening
 * figure), and it is the same reading the preview window and the save use.
 *
 * It answers to the purchase permission, so an accountant who may record
 * purchases does not need the treasury screen to see the number.
 */
async function GET__raw(request: Request) {
  const actor = await requireAction("purchases", "add");
  if (!actor) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const supplierId = searchParams.get("supplierId")?.trim();
  const companyId = searchParams.get("companyId")?.trim();
  if (!supplierId || !companyId) {
    return NextResponse.json(
      { error: "اختر الشركة والمورد أولاً.", code: "SUPPLIER_REQUIRED" },
      { status: 400 },
    );
  }

  const balance = await getTreasuryPartyBalance({ companyId, partyType: "SUPPLIER", partyId: supplierId });
  return NextResponse.json({
    supplierId,
    companyId,
    name: balance?.partyName ?? "",
    // PAYABLE is what the supplier is owed; anything else means we owe him
    // nothing and the line starts from zero rather than from a negative figure.
    payable: balance?.standing === "PAYABLE" ? Math.round(Number(balance.primaryAmount ?? 0) * 100) / 100 : 0,
  });
}

export const GET = withApiErrors(GET__raw);
