import { prisma } from "@/lib/prisma";
import { auditTransaction, type AuditTx } from "@/lib/audit";
import { postJournalEntry, resolveAccountId, AccountingError } from "@/lib/accounting/journal";

/**
 * Opening balances, posted in one action.
 *
 * A company that starts mid-life has debts, stock and cash already. This posts
 * them as one dated entry — customers, stock and cash on the debit side,
 * suppliers on the credit side, and whatever is left over to «أرصدة افتتاحية»
 * (3900) so the entry balances — and writes each customer's card and ledger,
 * each supplier's ledger, each treasury's opening balance and each shelf's
 * quantity.
 *
 * It lives here rather than in the route so the preview runs this same function
 * inside a transaction it throws away: the window then shows the entry the save
 * writes, not a second version of the same arithmetic.
 */

/** Set what a treasury opened with — and never overwrite money it already holds. */
async function setOpeningCash(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  treasuryId: string,
  amount: number,
): Promise<void> {
  const movements = await tx.treasuryTransaction.count({
    where: { treasuryId, isDeleted: false, status: "POSTED" },
  });
  if (movements > 0) {
    throw new AccountingError(
      `الخزينة دي فيها ${movements} سند مسجّل بالفعل، والرصيد الافتتاحي بيتسجل قبل أول حركة. مفيش تغيير في رصيدها من شاشة الأرصدة الافتتاحية — صحّح الفرق بسند استلام أو صرف، أو بسند عكسي للسند الغلط.`,
      "TREASURY_HAS_MOVEMENTS",
      409,
    );
  }
  await tx.treasury.update({
    where: { id: treasuryId },
    data: { openingBalance: amount, currentBalance: amount },
  });
}

export const OPENING_REF = "OPENING_BALANCE";
export const OPENING_REVERSAL_REF = "OPENING_BALANCE_REVERSAL";

export type OpeningBalancesResult = { entryId: string; difference: number; openingMovements: number };

export async function postOpeningBalances(input: {
  companyId: string;
  body: Record<string, unknown>;
  client?: typeof prisma;
}): Promise<OpeningBalancesResult> {
  const db = input.client ?? prisma;
  const body = input.body;
  const companyId = input.companyId;

    const date = body?.date ? new Date(String(body.date)) : new Date();
    if (Number.isNaN(date.getTime())) {
      throw new AccountingError("تاريخ الأرصدة الافتتاحية غير صالح.", "INVALID_DATE", 400);
    }

    const rawCustomerLines: Array<{ customerId: string; amount: number }> = [];
    if (Array.isArray(body?.customerLines)) {
      for (const line of body.customerLines) {
        const customerId = typeof line?.customerId === "string" ? line.customerId : "";
        const amount = Math.round(Number(line?.amount ?? 0) * 100) / 100;
        if (!customerId || !Number.isFinite(amount)) {
          throw new AccountingError("سطر عميل غير صالح: اختر العميل واكتب مبلغًا صحيحًا.", "INVALID_CUSTOMER_LINE", 400);
        }
        if (amount === 0) continue;
        if (rawCustomerLines.some((existing) => existing.customerId === customerId)) {
          throw new AccountingError("العميل مكرر في الأرصدة الافتتاحية. سطر واحد لكل عميل.", "DUPLICATE_CUSTOMER_LINE", 400);
        }
        rawCustomerLines.push({ customerId, amount });
      }
    }
    const customersTotal = rawCustomerLines.length
      ? Math.round(rawCustomerLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.customersTotal ?? 0) * 100) / 100;
    const rawSupplierLines: Array<{ supplierId: string; amount: number }> = [];
    if (Array.isArray(body?.supplierLines)) {
      for (const line of body.supplierLines) {
        const supplierId = typeof line?.supplierId === "string" ? line.supplierId : "";
        const amount = Math.round(Number(line?.amount ?? 0) * 100) / 100;
        if (!supplierId || !Number.isFinite(amount)) {
          throw new AccountingError("سطر مورد غير صالح: اختر المورد واكتب مبلغًا صحيحًا.", "INVALID_SUPPLIER_LINE", 400);
        }
        if (amount === 0) continue;
        if (rawSupplierLines.some((existing) => existing.supplierId === supplierId)) {
          throw new AccountingError("المورد مكرر في الأرصدة الافتتاحية. سطر واحد لكل مورد.", "DUPLICATE_SUPPLIER_LINE", 400);
        }
        rawSupplierLines.push({ supplierId, amount });
      }
    }
    const suppliersTotal = rawSupplierLines.length
      ? Math.round(rawSupplierLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.suppliersTotal ?? 0) * 100) / 100;
    // Cash is entered per treasury. The entry posts one line per till against
    // the same cash account, so an overdrawn treasury stays visible instead of
    // being netted into a single total the accountant never sees.
    const rawCashLines: Array<{ treasuryId: string; amount: number }> = [];
    if (Array.isArray(body?.cashLines)) {
      for (const line of body.cashLines) {
        const treasuryId = typeof line?.treasuryId === "string" ? line.treasuryId : "";
        const amount = Number(line?.amount ?? 0);
        if (!treasuryId || !Number.isFinite(amount)) {
          throw new AccountingError("سطر نقدية غير صالح: اختر الخزينة واكتب مبلغًا صحيحًا.", "INVALID_CASH_LINE", 400);
        }
        if (rawCashLines.some((existing) => existing.treasuryId === treasuryId)) {
          throw new AccountingError("الخزينة مكررة في أرصدة النقدية. سطر واحد لكل خزينة.", "DUPLICATE_CASH_LINE", 400);
        }
        rawCashLines.push({ treasuryId, amount: Math.round(amount * 100) / 100 });
      }
    }
    const cashTotal = rawCashLines.length
      ? Math.round(rawCashLines.reduce((sum, line) => sum + line.amount, 0) * 100) / 100
      : Math.round(Number(body?.cashTotal ?? 0) * 100) / 100;

    // The opening stock is entered as quantities, not as a value: the entry then
    // carries the same number the shelves will show (quantity × purchase price),
    // so Dr 1200 can never disagree with the stock report.
    const hasExplicitStockItems = Array.isArray(body?.stockItems);
    const rawStockItems: Array<{ productId: string; warehouseId: string; quantity: number }> = [];
    if (hasExplicitStockItems) {
      const seen = new Set<string>();
      for (const item of body.stockItems as Array<Record<string, unknown>>) {
        const productId = typeof item?.productId === "string" ? item.productId : "";
        const warehouseId = typeof item?.warehouseId === "string" ? item.warehouseId : "";
        const quantity = Number(item?.quantity);
        if (!productId || !warehouseId || !Number.isInteger(quantity) || quantity <= 0) {
          throw new AccountingError("صف المخزون الافتتاحي غير صالح: اختر الصنف والمخزن، والكمية لازم تكون عدد صحيح أكبر من صفر.", "INVALID_STOCK_ITEM", 400);
        }
        const key = `${warehouseId}:${productId}`;
        if (seen.has(key)) {
          throw new AccountingError("الصنف متكرر على نفس المخزن في المخزون الافتتاحي. اجمع الكمية في صف واحد.", "DUPLICATE_STOCK_ITEM", 400);
        }
        seen.add(key);
        rawStockItems.push({ productId, warehouseId, quantity });
      }
    }

    let stockValue: number;
    if (rawStockItems.length) {
      const [items, stockProducts] = await Promise.all([
        Promise.resolve(rawStockItems),
        db.product.findMany({
          where: { id: { in: rawStockItems.map((i) => i.productId) }, companyId },
          select: { id: true, purchasePrice: true },
        }),
      ]);
      const [warehouseRows] = await Promise.all([
        db.warehouse.findMany({ where: { id: { in: items.map((i) => i.warehouseId) }, companyId }, select: { id: true } }),
      ]);
      if (stockProducts.length !== new Set(items.map((i) => i.productId)).size) {
        throw new AccountingError("في صنف مش تابع للشركة دي.", "STOCK_PRODUCT_NOT_IN_COMPANY", 400);
      }
      if (warehouseRows.length !== new Set(items.map((i) => i.warehouseId)).size) {
        throw new AccountingError("في مخزن مش تابع للشركة دي.", "STOCK_WAREHOUSE_NOT_IN_COMPANY", 400);
      }
      const priceById = new Map(stockProducts.map((p) => [p.id, Number(p.purchasePrice ?? 0)]));
      const value = items.reduce((sum, item) => sum + (priceById.get(item.productId) ?? 0) * item.quantity, 0);
      stockValue = Math.round(value * 100) / 100;
    } else if (hasExplicitStockItems) {
      // The current screen sends [] when the accountant explicitly clears all
      // stock rows. Respect that choice instead of silently re-adding the
      // company's current inventory as opening stock.
      stockValue = 0;
    } else {
      stockValue = Math.round(Number(body?.stockValue ?? 0) * 100) / 100;
    }

    if (![customersTotal, suppliersTotal, stockValue, cashTotal].some((v) => Math.abs(v) > 0.005)) {
      throw new AccountingError("مفيش أرصدة افتتاحية تتسجل — كل الأرقام صفر.", "EMPTY_OPENING", 400);
    }

    if (rawSupplierLines.length) {
      const ownedSuppliers = await db.supplier.findMany({
        where: { id: { in: rawSupplierLines.map((line) => line.supplierId) }, companyId },
        select: { id: true },
      });
      if (ownedSuppliers.length !== rawSupplierLines.length) {
        throw new AccountingError("في مورد مش تابع للشركة دي.", "SUPPLIER_NOT_IN_COMPANY", 400);
      }
    }

    if (rawCustomerLines.length) {
      const customerIds = [...new Set(rawCustomerLines.map((line) => line.customerId))];
      const customerCards = await db.customer.findMany({
        where: { id: { in: customerIds } },
        select: { id: true, companyId: true },
      });
      const ownIds = new Set(customerCards.filter((card) => card.companyId === companyId).map((card) => card.id));
      // A card with no company of its own is shared between companies: the
      // ledger row is what binds it to these books, and the screen follows the
      // same rule, so the two cannot disagree about who is in the list.
      const sharedIds = customerCards.filter((card) => card.companyId === null).map((card) => card.id);
      const sharedBound = sharedIds.length
        ? new Set(
            (
              await db.customerLedger.findMany({
                where: { companyId, customerId: { in: sharedIds } },
                select: { customerId: true },
              })
            ).map((row) => row.customerId),
          )
        : new Set<string>();
      const foreign = customerCards.find(
        (card) => card.companyId !== null && card.companyId !== companyId,
      );
      if (foreign) {
        throw new AccountingError(
          "العميل ده تابع لشركة تانية، ومينفعش يتفتح له رصيد هنا — رصيده بيتظبط من شركته.",
          "CUSTOMER_NOT_IN_COMPANY",
          400,
        );
      }
      const unknown = customerIds.filter((id) => !ownIds.has(id) && !sharedBound.has(id));
      if (unknown.length) {
        throw new AccountingError("في عميل مش تابع للشركة دي.", "CUSTOMER_NOT_IN_COMPANY", 400);
      }
    }

    if (rawCashLines.length) {
      const owned = await db.treasury.findMany({
        where: { id: { in: rawCashLines.map((line) => line.treasuryId) }, companyId },
        select: { id: true },
      });
      if (owned.length !== rawCashLines.length) {
        throw new AccountingError("في خزينة مش تابعة للشركة دي.", "CASH_TREASURY_NOT_IN_COMPANY", 400);
      }
    }

    const runOn = async (tx: AuditTx) => {
      // A reversed posting is history, not a live one: the company can post
      // again after its entry has been reversed, and only then.
      const [postedEntries, reversedEntries] = await Promise.all([
        tx.journalEntry.findMany({ where: { companyId, referenceType: OPENING_REF }, select: { id: true } }),
        tx.journalEntry.findMany({
          where: { companyId, referenceType: OPENING_REVERSAL_REF },
          select: { referenceId: true },
        }),
      ]);
      const reversedIds = new Set(reversedEntries.map((entry) => entry.referenceId ?? ""));
      const existing = postedEntries.filter((entry) => !reversedIds.has(entry.id)).length;
      if (existing > 0) {
        throw new AccountingError(
          "الشركة دي اتسجلت لها أرصدة افتتاحية قبل كده. لو محتاج تعديل، اعكس القيد القديم أولاً.",
          "OPENING_ALREADY_POSTED",
          409,
        );
      }

      const [receivable, inventory, cash, payable, equity] = await Promise.all([
        resolveAccountId(tx, companyId, "CUSTOMER_RECEIVABLE"),
        resolveAccountId(tx, companyId, "INVENTORY"),
        resolveAccountId(tx, companyId, "CASH"),
        resolveAccountId(tx, companyId, "SUPPLIER_PAYABLE"),
        tx.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true } }),
      ]);
      if (!equity) {
        throw new AccountingError(
          "مش هنقدر نسجل الأرصدة الافتتاحية لأن حساب «3900 أرصدة افتتاحية» مش موجود في دليل الشركة. ضيفه وبعدها كرر.",
          "CHART_OF_ACCOUNTS_INCOMPLETE",
          409,
        );
      }

      // Each figure goes on the side its sign asks for. A treasury can be
      // overdrawn on the day the books open, and dropping that from the entry
      // would post something different from the screen the accountant approved.
      const side = (accountId: string, value: number, naturalDebit: boolean) => {
        if (Math.abs(value) < 0.005) return [];
        const debit = naturalDebit ? value > 0 : value < 0;
        return [{ accountId, debit: debit ? Math.abs(value) : 0, credit: debit ? 0 : Math.abs(value) }];
      };
      const lines = [
        ...side(receivable, customersTotal, true),
        ...side(inventory, stockValue, true),
        ...(rawCashLines.length
          ? rawCashLines.flatMap((line) => side(cash, line.amount, true))
          : side(cash, cashTotal, true)),
        ...side(payable, suppliersTotal, false),
      ];
      const debit = lines.reduce((s, l) => s + (l.debit ?? 0), 0);
      const credit = lines.reduce((s, l) => s + (l.credit ?? 0), 0);
      const difference = Math.round((debit - credit) * 100) / 100;
      // Whatever is left over is the opening equity — that is what makes the
      // entry balance and the balance sheet honest.
      lines.push(
        difference >= 0
          ? { accountId: equity.id, debit: 0, credit: Math.abs(difference) }
          : { accountId: equity.id, debit: Math.abs(difference), credit: 0 },
      );

      const entryId = await postJournalEntry(tx, {
        companyId,
        date,
        description: "أرصدة افتتاحية",
        referenceType: OPENING_REF,
        referenceId: companyId,
        lines,
      });

      // Each customer's opening balance lands on his own card and his ledger
      // row, so the customer screen, the statement and the dashboard all read
      // the same debt the entry put on 1100.
      for (const line of rawCustomerLines) {
        await tx.customer.update({
          where: { id: line.customerId },
          data: {
            totalDebt: { increment: line.amount },
            remainingDebt: { increment: line.amount },
          },
        });
        await tx.customerLedger.upsert({
          where: { customerId_companyId: { customerId: line.customerId, companyId } },
          create: { customerId: line.customerId, companyId, balance: line.amount },
          update: { balance: { increment: line.amount } },
        });
      }

      // The supplier has no balance on his card, so his ledger row is the only
      // place 2001 can be read supplier by supplier.
      for (const line of rawSupplierLines) {
        await tx.supplierLedger.upsert({
          where: { supplierId_companyId: { supplierId: line.supplierId, companyId } },
          create: { supplierId: line.supplierId, companyId, balance: -line.amount },
          update: { balance: { increment: -line.amount } },
        });
      }

      // The cash the books open with becomes the treasury itself. Without this
      // the entry debits 1001 while every treasury still reads zero, so
      // "1001 = sum of the treasuries" could never hold on a fresh company —
      // the screen would be posting a number the treasury page denies.
      if (rawCashLines.length) {
        for (const line of rawCashLines) {
          // A till left at zero is not being opened: the form always carries a
          // row per treasury, and a company that already moved money through its
          // tills would otherwise never be able to post opening customers or
          // stock at all. The refusal belongs to a till whose figure is set.
          if (Math.abs(Number(line.amount ?? 0)) < 0.005) continue;
          await setOpeningCash(tx, line.treasuryId, line.amount);
        }
      } else if (Math.abs(cashTotal) > 0.005) {
        // No treasury was named: put the total on the company's default till so
        // the balance exists somewhere instead of only in the journal.
        const fallback = await tx.treasury.findFirst({
          where: { companyId, isActive: true },
          orderBy: [{ isDefault: "desc" }, { createdAt: "asc" }],
          select: { id: true },
        });
        if (!fallback) {
          throw new AccountingError(
            "في نقدية افتتاحية بلا خزينة. اعمل خزينة للشركة أو سجّل المبلغ لكل خزينة.",
            "CASH_TREASURY_REQUIRED",
            409,
          );
        }
        await setOpeningCash(tx, fallback.id, cashTotal);
      }

      // The stock the books open with becomes the shelf itself: the row is
      // created when the company has never held the product, and its quantity is
      // set to the opening quantity. This is the one place allowed to do that —
      // /api/inventory still refuses to invent stock out of nothing, because a
      // purchase, a sale and an adjustment must all start from a real document.
      // Every row also gets its OPENING_IN movement so the product card and the
      // movement history start from the same number.
      if (rawStockItems.length) {
        for (const item of rawStockItems) {
          await tx.warehouseInventory.upsert({
            where: { warehouseId_productId: { warehouseId: item.warehouseId, productId: item.productId } },
            create: { warehouseId: item.warehouseId, productId: item.productId, quantity: item.quantity },
            update: { quantity: item.quantity },
          });
        }
      }
      const stockRows = rawStockItems.length
        ? rawStockItems
        : hasExplicitStockItems
          ? []
          : await tx.warehouseInventory.findMany({
            where: { warehouse: { companyId } },
            select: { warehouseId: true, productId: true, quantity: true },
          });
      const openingMovements = stockRows.filter((row) => Number(row.quantity) > 0);
      if (openingMovements.length) {
        await tx.stockMovement.createMany({
          data: openingMovements.map((row) => ({
            warehouseId: row.warehouseId,
            productId: row.productId,
            quantity: Number(row.quantity),
            movementType: "OPENING_IN" as const,
            referenceId: companyId,
            notes: "رصيد افتتاحي",
          })),
        });
      }

      // What this posting wrote, line by line, so a reversal can put every
      // customer, supplier, till and shelf back exactly where it found it.
      const linesToStore = [
        ...rawCustomerLines.map((line) => ({
          companyId,
          entryId,
          kind: "CUSTOMER",
          refId: line.customerId,
          amount: line.amount,
        })),
        ...rawSupplierLines.map((line) => ({
          companyId,
          entryId,
          kind: "SUPPLIER",
          refId: line.supplierId,
          amount: line.amount,
        })),
        ...rawCashLines.map((line) => ({
          companyId,
          entryId,
          kind: "TREASURY",
          refId: line.treasuryId,
          amount: line.amount,
        })),
        ...openingMovements.map((row) => ({
          companyId,
          entryId,
          kind: "STOCK",
          refId: row.productId,
          secondRefId: row.warehouseId,
          quantity: Number(row.quantity),
        })),
      ];
      if (linesToStore.length) {
        await tx.openingBalanceLine.createMany({ data: linesToStore });
      }

      return { entryId, difference, openingMovements: openingMovements.length };
    };

  if (input.client) return runOn(input.client as unknown as AuditTx);
  return auditTransaction(runOn, { timeout: 30_000, maxWait: 15_000 });


}
