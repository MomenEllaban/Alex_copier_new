import { prisma } from "@/lib/prisma";
import { postTreasuryTransaction } from "@/lib/treasury";
import { postOpeningCashLine } from "@/lib/accounting/opening-cash-line";
import { AccountingError } from "@/lib/accounting/journal";

/**
 * Open a treasury box.
 *
 * The box opens empty and the opening balance arrives as a receipt voucher into
 * it, with its own entry — cash debited, «أرصدة افتتاحية» credited — instead of
 * being typed onto the card. It lives here so the window before the save can run
 * the same write inside a transaction it throws away and show the receipt, the
 * accounts and the balance the accountant is about to create.
 */
export type CreateTreasuryInput = {
  companyId: string | null;
  name: string;
  code: string;
  type: "CASH" | "BANK" | "CUSTODY";
  currency: string;
  openingBalance: number;
  allowNegative: boolean;
  isDefault: boolean;
  notes: string | null;
  actorId: string;
  client?: typeof prisma;
};

export async function createTreasury(input: CreateTreasuryInput) {
  const client = input.client ?? prisma;

  if (input.isDefault) {
    await client.treasury.updateMany({
      where: { companyId: input.companyId, isDefault: true },
      data: { isDefault: false },
    });
  }

  const treasury = await client.treasury.create({
    data: {
      companyId: input.companyId,
      code: input.code,
      name: input.name,
      type: input.type,
      currency: input.currency,
      openingBalance: 0,
      currentBalance: 0,
      allowNegative: input.allowNegative,
      isDefault: input.isDefault,
      isActive: true,
      notes: input.notes,
    },
    include: {
      company: { select: { id: true, name: true, nameAr: true } },
      _count: { select: { transactions: true } },
    },
  });

  if (input.openingBalance > 0) {
    if (!input.companyId) {
      throw new AccountingError(
        "الرصيد الافتتاحي محتاج شركة، عشان القيد يتسجل في دليل حساباتها. اختار الشركة الأول.",
        "COMPANY_REQUIRED",
        400,
      );
    }
    await postTreasuryTransaction(client as never, {
      companyId: input.companyId,
      treasuryId: treasury.id,
      direction: "IN",
      voucherType: "RECEIPT",
      amount: input.openingBalance,
      description: `رصيد افتتاحي للخزينة ${input.name}`,
      partyType: "OTHER",
      createdBy: input.actorId,
      accounting: "skip",
    });
    await postOpeningCashLine(client as never, {
      companyId: input.companyId,
      treasuryId: treasury.id,
      treasuryName: input.name,
      amount: input.openingBalance,
      date: new Date(),
    });
  }

  return input.openingBalance > 0 ? { ...treasury, currentBalance: input.openingBalance } : treasury;
}
