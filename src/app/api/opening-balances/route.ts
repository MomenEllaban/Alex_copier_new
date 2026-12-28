import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { AccountingError, resolveAccountId } from "@/lib/accounting/journal";
import { postOpeningBalances, OPENING_REF, OPENING_REVERSAL_REF } from "@/lib/accounting/opening-balances-service";
export { OPENING_REF, OPENING_REVERSAL_REF };
import { previewOpeningBalances } from "@/lib/accounting/preview-opening-balances";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";

/**
 * Opening balances, in one action.
 *
 * A company that starts mid-life has debts, stock and cash already. This posts
 * them as one dated entry: customers' balances and stock and cash on the debit
 * side, suppliers' balances on the credit side, and whatever is left over goes
 * to «أرصدة افتتاحية» (3900) so the entry balances and the balance sheet tells
 * the truth from day one.
 *
 * GET reports what the cards and the shelves say today, so the screen can show
 * the accountant the numbers before he confirms. POST writes it. Nothing here
 * is automatic: it never runs on its own, and a company that has already been
 * posted is refused rather than doubled.
 */
export /**
 * Set what a treasury opened with — and never overwrite money it already holds.
 *
 * Writing `currentBalance = amount` made this screen a way to erase a treasury:
 * entering opening balances on a box holding 1,005,676 set it to the figure
 * typed here, with no voucher, no journal entry and no warning, while every
 * voucher and ledger line for that box stayed exactly as it was. The opening
 * balance belongs before the first movement: a box that already has posted
 * vouchers is refused with a message that names the way to correct it, and a box
 * that has none gets the opening figure as its balance because nothing else has
 * moved it.
 */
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

async function GET__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());
  const { searchParams } = new URL(request.url);
  const companyId = searchParams.get("companyId") ?? "";
  if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
  }

  const [
    customers,
    customerRows,
    suppliers,
    supplierLedgers,
    stock,
    treasuries,
    postedEntries,
    reversalEntries,
    products,
    warehouses,
    existingEntries,
    movedProducts,
  ] = await Promise.all([
    prisma.customerLedger.findMany({ where: { companyId }, select: { customerId: true, balance: true } }),
    // Opening balances are entered per customer, not as one total: a total
    // leaves every customer card at zero, so the customer ledger can never
    // equal account 1100 — which is the whole point of the screen.
    // Every customer of the company, with what his card says and what his
    // ledger row says. A go-live company types his balance here even though
    // both are still zero, so filtering on a debt would leave him no rows.
    // كل عملاء الشركة، مش اللي عليهم مديونية بس: الأرصدة الافتتاحية بتتكتب من
    // الدفتر الورقي وقت الترحيل، فعميل رصيده صفر في السيستم لسه محتاج سطر
    // يكتب فيه رقمه. الكروت المشتركة (بلا شركة) بتظهر كمان، والرصيد اللي
    // بيتسجل بيتحط على دفتر الشركة المختارة.
    prisma.customer.findMany({
      where: { isActive: true, OR: [{ companyId }, { companyId: null }] },
      select: { id: true, name: true, code: true, remainingDebt: true },
      orderBy: [{ name: "asc" }],
      take: 5000,
    }),
    prisma.supplier.findMany({
      where: { isActive: true, companyId },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
      take: 5000,
    }),
    prisma.supplierLedger.findMany({ where: { companyId }, select: { supplierId: true, balance: true } }),
    prisma.warehouseInventory.findMany({
      where: { warehouse: { companyId } },
      select: { quantity: true, warehouseId: true, productId: true, product: { select: { purchasePrice: true } } },
    }),
    prisma.treasury.findMany({ where: { companyId }, select: { id: true, name: true, currentBalance: true } }),
    prisma.journalEntry.findMany({
      where: { companyId, referenceType: OPENING_REF },
      select: { id: true },
    }),
    prisma.journalEntry.findMany({
      where: { companyId, referenceType: OPENING_REVERSAL_REF },
      select: { referenceId: true },
    }),
    prisma.product.findMany({
      where: { companyId },
      select: { id: true, name: true, sku: true, purchasePrice: true },
      orderBy: { name: "asc" },
    }),
    prisma.warehouse.findMany({
      where: { companyId },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    }),
    // A company that already trades is not opening its books for the first
    // time, so the screen has to say out loud that posting here adds to figures
    // that are already on the books.
    prisma.journalEntry.count({ where: { companyId } }),
    // Which products already moved in this company. Their quantity on the shelf
    // is the result of purchases and sales, not an opening balance, so the
    // screen must not offer it again: accepting the suggestion doubled the
    // stock of every company that was already trading.
    // Which products already have a real movement. An OPENING_IN movement is
    // not one: it is the units of an opening balance waiting for the entry, and
    // treating it as movement left a product entered from the stock screen (or
    // from the product import) valued on the shelf and missing from the books —
    // the screen skipped it and nothing ever posted its value.
    prisma.stockMovement.findMany({
      where: { warehouse: { companyId }, movementType: { not: "OPENING_IN" } },
      select: { productId: true },
      distinct: ["productId"],
    }),
  ]);

  // An entry that has been reversed is history: the screen opens again so the
  // manager can post the corrected numbers.
  const reversedOpeningIds = new Set(reversalEntries.map((entry) => entry.referenceId ?? ""));
  const liveOpeningIds = postedEntries
    .filter((entry) => !reversedOpeningIds.has(entry.id))
    .map((entry) => entry.id);
  const posted = liveOpeningIds.length;

  // What each line was posted with, and what corrections did to it afterwards.
  // A correction is its own entry, so the original figure never changes: the
  // screen needs both numbers to show the accountant «الأصلي · التصحيحات ·
  // الحالي» instead of a figure that quietly moved.
  const openingLines = await prisma.openingBalanceLine.findMany({
    where: { companyId },
    select: { entryId: true, kind: true, refId: true, amount: true },
  });
  const liveOpeningIdSet = new Set(liveOpeningIds);
  const corrections: Record<string, { original: number; adjusted: number }> = {};
  for (const line of openingLines) {
    const key = `${line.kind}:${line.refId}`;
    const bucket = corrections[key] ?? { original: 0, adjusted: 0 };
    if (liveOpeningIdSet.has(line.entryId)) bucket.original = Math.round((bucket.original + Number(line.amount ?? 0)) * 100) / 100;
    else bucket.adjusted = Math.round((bucket.adjusted + Number(line.amount ?? 0)) * 100) / 100;
    corrections[key] = bucket;
  }

  const supplierLedgerBySupplier = new Map<string, number>();
  for (const row of supplierLedgers) supplierLedgerBySupplier.set(row.supplierId, Number(row.balance ?? 0));

  const ledgerByCustomer = new Map<string, number>();
  for (const row of customers) ledgerByCustomer.set(row.customerId, Number(row.balance ?? 0));

  // A customer can sit on a company's ledger while his card belongs to no
  // company at all: the ledger row is what binds him to the books, so the
  // screen follows the ledger as well as the card.
  const knownCustomerIds = new Set(customerRows.map((row) => row.id));
  const ledgerOnlyIds = [...ledgerByCustomer.keys()].filter((id) => !knownCustomerIds.has(id));
  const ledgerOnlyCustomers = ledgerOnlyIds.length
    ? await prisma.customer.findMany({
        // A card that belongs to another company is not this company's to open:
        // posting it here would move that company's card, and the save refuses
        // it. Only a card with no company of its own is shared, and the ledger
        // row above is what binds it to these books.
        where: {
          id: { in: ledgerOnlyIds },
          isActive: true,
          OR: [{ companyId: null }, { companyId }],
        },
        select: { id: true, name: true, remainingDebt: true },
      })
    : [];
  const openingCustomers = [...customerRows, ...ledgerOnlyCustomers].sort(
    (a, b) => (ledgerByCustomer.get(b.id) ?? 0) - (ledgerByCustomer.get(a.id) ?? 0),
  );

  // A product that has only ever been brought in as opening stock still
  // belongs here: its units are on the shelf and its value is not in the
  // ledger. Anything that really moved (a sale, a purchase, an adjustment, a
  // transfer) is left out, so the same value is never posted twice.
  const movedProductIds = new Set(movedProducts.map((row) => row.productId));
  const openingStock = stock.filter(
    (row) => Number(row.quantity) > 0 && !movedProductIds.has(row.productId),
  );

  const stockValue = openingStock.reduce(
    (sum, row) => sum + Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0),
    0,
  );

  // The codes the entry will actually use, read from the company's own chart:
  // the confirmation used to name 1200 and 3900 no matter what the plan posted,
  // so an accountant approving 1100/2001 was told about two other accounts.
  // A chart that cannot be read must not stop the screen from loading: the
  // dialog falls back to the plain code, and the posting itself still refuses
  // with the missing account named.
  const accounts = await (async () => {
    try {
      const [receivableId, inventoryId, cashId, payableId] = await Promise.all([
        resolveAccountId(prisma as never, companyId, "CUSTOMER_RECEIVABLE").catch(() => null),
        resolveAccountId(prisma as never, companyId, "INVENTORY").catch(() => null),
        resolveAccountId(prisma as never, companyId, "CASH").catch(() => null),
        resolveAccountId(prisma as never, companyId, "SUPPLIER_PAYABLE").catch(() => null),
      ]);
      const equityRow = await prisma.account.findFirst({
        where: { companyId, code: "3900" },
        select: { id: true, code: true, name: true },
      });
      const accountRows = await prisma.account.findMany({
        where: {
          companyId,
          id: { in: [receivableId, inventoryId, cashId, payableId].filter((id): id is string => Boolean(id)) },
        },
        select: { id: true, code: true, name: true },
      });
      const accountById = new Map(accountRows.map((row) => [row.id, row]));
      const accountOf = (id: string | null) => {
        const row = id ? accountById.get(id) : undefined;
        return row ? { code: row.code, name: row.name } : null;
      };
      return {
        receivable: accountOf(receivableId),
        inventory: accountOf(inventoryId),
        cash: accountOf(cashId),
        payable: accountOf(payableId),
        equity: equityRow ? { code: equityRow.code, name: equityRow.name } : null,
      };
    } catch {
      return null;
    }
  })();

  return NextResponse.json({
    companyId,
    accounts,
    alreadyPosted: posted > 0,
    // A correction corrects a posting that exists, so the screen only offers it
    // once there is a live opening entry to correct.
    canCorrect: posted > 0,
    corrections,
    suggested: {
      customersTotal: Math.round(customers.reduce((s, c) => s + Number(c.balance ?? 0), 0) * 100) / 100,
      suppliersCount: suppliers.length,
      suppliers: suppliers.map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        ledger: Math.round(Number(supplierLedgerBySupplier.get(supplier.id) ?? 0) * 100) / 100,
      })),
      stockValue: Math.round(stockValue * 100) / 100,
      treasuries: treasuries.map((t) => ({ id: t.id, name: t.name, balance: t.currentBalance })),
      customers: openingCustomers.map((customer) => ({
        id: customer.id,
        name: customer.name,
        balance: Math.round(Number(customer.remainingDebt ?? 0) * 100) / 100,
        ledger: Math.round(Number(ledgerByCustomer.get(customer.id) ?? 0) * 100) / 100,
      })),
      customersShown: openingCustomers.length,
    },
    // The shelves the books open with: a company that starts mid-life has stock
    // before it has a single purchase invoice, so the screen lets the accountant
    // type the quantities instead of asking him to invent a purchase.
    products: products.map((p) => ({ id: p.id, name: p.name, sku: p.sku, purchasePrice: p.purchasePrice })),
    warehouses: warehouses.map((w) => ({ id: w.id, name: w.name })),
    // What is on the shelf as opening stock and still has no value in the
    // books. Before the opening entry is posted this is what the form offers;
    // after it is posted the screen says so out loud instead of leaving the
    // units quietly unposted.
    unpostedStock: {
      count: openingStock.length,
      value: Math.round(stockValue * 100) / 100,
      items: openingStock.map((row) => ({
        productId: row.productId,
        productName:
          products.find((product) => product.id === row.productId)?.name ?? row.productId,
        warehouseId: row.warehouseId,
        quantity: Number(row.quantity ?? 0),
        unitCost: Number(row.product?.purchasePrice ?? 0),
        value: Math.round(Number(row.product?.purchasePrice ?? 0) * Number(row.quantity ?? 0) * 100) / 100,
      })),
    },
    stockItems: openingStock.map((row) => ({
      warehouseId: row.warehouseId,
      productId: row.productId,
      quantity: Number(row.quantity),
    })),
    existingEntries,
  });
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) return authFailure(await requireAuth());
    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId : "";
    if (!companyId) return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
    }
    // What this posting will do, before it does it: the entry line by line, the
    // balancing figure, and what else it writes.
    if (body?.action === "preview") {
      return NextResponse.json(await previewOpeningBalances({ companyId, body: body as Record<string, unknown> }));
    }
    if (body?.dryRun === true) return NextResponse.json({ dryRun: true, plan: body });

    const result = await postOpeningBalances({ companyId, body: body as Record<string, unknown> });
    return NextResponse.json({ ok: true, ...result }, { status: 201 });

  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("[opening-balances] POST failed:", error);
    return NextResponse.json({ error: "تعذر تسجيل الأرصدة الافتتاحية. لم يتسجل شيء.", code: "OPENING_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
