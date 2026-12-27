import { prisma } from "@/lib/prisma";
import { resolveAccountId } from "@/lib/accounting/journal";
import type { ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * What posting opening balances will do, before it does it.
 *
 * The save posts one dated entry: customers, stock and cash on the debit side,
 * suppliers on the credit side, and whatever is left goes to «3900 أرصدة
 * افتتاحية» so the balance sheet starts honest. It also writes each customer's
 * card and ledger, each supplier's ledger, each treasury's opening balance and
 * each shelf's quantity.
 *
 * The window shows that entry line by line, the balancing figure, and what else
 * moves — from the same rules the route applies. The numbers are the sums of what
 * the accountant entered and the products' own purchase prices, read here from
 * the database rather than estimated on the screen.
 */
type Line = { customerId: string; amount: number };
type SupplierLine = { supplierId: string; amount: number };
type CashLine = { treasuryId: string; amount: number };
type StockItem = { productId: string; warehouseId: string; quantity: number };

const money = (value: unknown) => Math.round(Number(value ?? 0) * 100) / 100;

export async function previewOpeningBalances(options: {
  companyId: string;
  body: Record<string, unknown>;
}): Promise<ImpactPreview> {
  const { companyId, body } = options;

  const customerLines = (Array.isArray(body.customerLines) ? body.customerLines : []) as Line[];
  const supplierLines = (Array.isArray(body.supplierLines) ? body.supplierLines : []) as SupplierLine[];
  const cashLines = (Array.isArray(body.cashLines) ? body.cashLines : []) as CashLine[];
  const hasStockItems = Array.isArray(body.stockItems);
  const stockItems = (hasStockItems ? body.stockItems : []) as StockItem[];

  const customersTotal = customerLines.length
    ? money(customerLines.reduce((sum, line) => sum + money(line.amount), 0))
    : money(body.customersTotal);
  const suppliersTotal = supplierLines.length
    ? money(supplierLines.reduce((sum, line) => sum + money(line.amount), 0))
    : money(body.suppliersTotal);
  const cashTotal = cashLines.length
    ? money(cashLines.reduce((sum, line) => sum + money(line.amount), 0))
    : money(body.cashTotal);

  let stockValue = money(body.stockValue);
  if (stockItems.length) {
    const products = await prisma.product.findMany({
      where: { id: { in: stockItems.map((i) => i.productId) }, companyId },
      select: { id: true, purchasePrice: true },
    });
    const priceById = new Map(products.map((p) => [p.id, Number(p.purchasePrice ?? 0)]));
    stockValue = money(stockItems.reduce((sum, item) => sum + (priceById.get(item.productId) ?? 0) * item.quantity, 0));
  } else if (hasStockItems) {
    stockValue = 0;
  }

  // What is already there: a second posting is refused, and a treasury that has
  // moved already cannot take an opening figure.
  const [postedEntries, reversedEntries, treasuryMovements] = await Promise.all([
    prisma.journalEntry.findMany({ where: { companyId, referenceType: "OPENING_BALANCE" }, select: { id: true, entryNumber: true } }),
    prisma.journalEntry.findMany({ where: { companyId, referenceType: "OPENING_BALANCE_REVERSAL" }, select: { referenceId: true } }),
    cashLines.length
      ? prisma.treasuryTransaction.groupBy({
          by: ["treasuryId"],
          where: { treasuryId: { in: cashLines.map((l) => l.treasuryId) }, status: "POSTED", isDeleted: false },
          _count: { _all: true },
        })
      : Promise.resolve([] as { treasuryId: string; _count: { _all: number } }[]),
  ]);
  const reversedIds = new Set(reversedEntries.map((e) => e.referenceId ?? ""));
  const live = postedEntries.filter((e) => !reversedIds.has(e.id));

  const accounts = await Promise.all([
    resolveAccountId(prisma as never, companyId, "CUSTOMER_RECEIVABLE").catch(() => null),
    resolveAccountId(prisma as never, companyId, "INVENTORY").catch(() => null),
    resolveAccountId(prisma as never, companyId, "CASH").catch(() => null),
    resolveAccountId(prisma as never, companyId, "SUPPLIER_PAYABLE").catch(() => null),
    prisma.account.findFirst({ where: { companyId, code: "3900" }, select: { id: true, name: true } }),
  ]);
  const [receivable, inventory, cash, payable, equity] = accounts;
  const accountName = async (id: string | null | undefined, fallback: string) => {
    if (!id) return fallback;
    const row = await prisma.account.findUnique({ where: { id }, select: { name: true } });
    return row?.name || fallback;
  };
  const [receivableName, inventoryName, cashName, payableName] = await Promise.all([
    accountName(receivable, "عملاء"),
    accountName(inventory, "مخزون"),
    accountName(cash, "نقدية"),
    accountName(payable, "موردون"),
  ]);

  const side = (value: number, naturalDebit: boolean) => {
    if (Math.abs(value) < 0.005) return { debit: 0, credit: 0 };
    const debit = naturalDebit ? value > 0 : value < 0;
    return { debit: debit ? Math.abs(value) : 0, credit: debit ? 0 : Math.abs(value) };
  };
  const lines = [
    { account: receivableName, ...side(customersTotal, true) },
    { account: inventoryName, ...side(stockValue, true) },
    ...(cashLines.length
      ? cashLines.map((line) => ({ account: cashName, ...side(line.amount, true) }))
      : [{ account: cashName, ...side(cashTotal, true) }]),
    { account: payableName, ...side(suppliersTotal, false) },
  ];
  const debit = lines.reduce((sum, line) => sum + line.debit, 0);
  const credit = lines.reduce((sum, line) => sum + line.credit, 0);
  const difference = money(debit - credit);
  lines.push({
    account: equity?.name || "أرصدة افتتاحية (3900)",
    debit: difference < 0 ? Math.abs(difference) : 0,
    credit: difference >= 0 ? Math.abs(difference) : 0,
  });

  const warnings: string[] = [];
  if (live.length) {
    warnings.push(
      `الشركة دي ليها قيد أرصدة افتتاحية قائم (${live[0].entryNumber ?? ""}) — الحفظ هيرفض. لو محتاج تعديل، اعكس القيد القديم الأول.`,
    );
  }
  if (!equity) {
    warnings.push("حساب «3900 أرصدة افتتاحية» مش موجود في دليل الحسابات — الحفظ هيرفض لحد ما يتضاف.");
  }
  for (const row of treasuryMovements) {
    if (row._count._all > 0) {
      warnings.push(`خزينة فيها ${row._count._all} سند مسجّل بالفعل — رصيدها الافتتاحي مش هيتكتب، والحفظ هيرفض. صحّح بسند عكس.`);
    }
  }
  if (![customersTotal, suppliersTotal, stockValue, cashTotal].some((v) => Math.abs(v) > 0.005)) {
    warnings.push("كل الأرقام صفر — مفيش أرصدة افتتاحية تتسجل.");
  }

  return {
    kind: "تسجيل الأرصدة الافتتاحية",
    reference: body.date ? new Date(String(body.date)).toLocaleDateString("ar-EG-u-nu-latn") : null,
    party: null,
    amounts: [
      { label: "أرصدة العملاء", value: customersTotal },
      { label: "قيمة المخزون الافتتاحي", value: stockValue },
      { label: "النقدية الافتتاحية", value: cashTotal },
      { label: "أرصدة الموردين", value: suppliersTotal },
      { label: "الفرق على حساب الأرصدة الافتتاحية", value: Math.abs(difference), emphasis: true },
    ],
    effects: [
      { label: "عملاء", before: "—", after: customerLines.length ? `${customerLines.length} عميل` : "إجمالي واحد", format: "count" },
      { label: "موردون", before: "—", after: supplierLines.length ? `${supplierLines.length} مورد` : "إجمالي واحد", format: "count" },
      { label: "خزائن", before: "—", after: cashLines.length ? `${cashLines.length} خزينة` : "الخزينة الافتراضية", format: "count" },
      {
        label: "أصناف المخزون",
        before: "—",
        after: stockItems.length ? `${stockItems.length} صنف` : "بدون",
        format: "count",
      },
      { label: "قيود سابقة", before: live.length ? "قيد قائم" : "لا يوجد", after: "قيد افتتاحي جديد" },
      {
        label: "بطاقات العملاء والخزائن والأرفف",
        before: "—",
        after: "بتتحدّث بالأرقام دي",
        note: "رصيد كل عميل، ورصيد كل خزينة، وكمية كل صنف على الرف",
      },
    ],
    journal: {
      label: "قيد الأرصدة الافتتاحية",
      total: Math.max(debit, credit) + Math.abs(difference),
      lines,
    },
    warnings,
  };
}
