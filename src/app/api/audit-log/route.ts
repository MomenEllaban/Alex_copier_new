import { NextResponse } from "next/server";
import { groupBatchRows } from "@/lib/audit-batch-group";
import { orderByOf, resolveSort } from "@/lib/list-sort";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { auditRecordRef, describeAuditRow } from "@/lib/audit-readability";
import { startOfEgyptDay } from "@/lib/datetime";

/**
 * The change log, read-only.
 *
 * There is no POST, PUT or DELETE here on purpose: the log is written by the
 * database layer for every write in the system, and nothing in the app can edit
 * or erase a row — not even an administrator.
 */

type AuditRowLike = { before: unknown; after: unknown };

function idsIn(rows: AuditRowLike[], fields: string[]): string[] {
  const found = new Set<string>();
  for (const row of rows) {
    for (const snapshot of [row.before, row.after]) {
      if (!snapshot || typeof snapshot !== "object") continue;
      for (const field of fields) {
        const value = (snapshot as Record<string, unknown>)[field];
        if (typeof value === "string" && value.length >= 6) found.add(value);
      }
    }
  }
  return [...found];
}

/** Turn the internal ids that appear in a row into the names the screens show. */
async function resolveRowNames(rows: AuditRowLike[]): Promise<Record<string, string>> {
  const names: Record<string, string> = {};
  const [treasuryIds, customerIds, supplierIds, productIds, employeeIds, userLabels, orderIds, voucherIds, companyIds] = [
    idsIn(rows, ["treasuryId", "paymentTreasuryId", "shippingTreasuryId", "fromTreasuryId", "toTreasuryId"]),
    idsIn(rows, ["customerId"]),
    idsIn(rows, ["supplierId"]),
    idsIn(rows, ["productId"]),
    idsIn(rows, ["employeeId"]),
    idsIn(rows, ["userId", "actorId", "createdBy", "approvedBy", "verifiedBy", "deletedBy"]),
    idsIn(rows, ["salesOrderId", "purchaseOrderId"]),
    idsIn(rows, ["journalEntryId", "disbursementJournalEntryId"]),
    // A company id read as «سجل داخلي» told the reader nothing: the company has
    // a name and the log should show it.
    idsIn(rows, ["companyId"]),
  ];

  const [treasuries, customers, suppliers, products, employees, users, salesOrders, purchaseOrders, vouchers, companies] = await Promise.all([
    treasuryIds.length ? prisma.treasury.findMany({ where: { id: { in: treasuryIds } }, select: { id: true, name: true } }) : [],
    customerIds.length ? prisma.customer.findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } }) : [],
    supplierIds.length ? prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } }) : [],
    productIds.length ? prisma.product.findMany({ where: { id: { in: productIds } }, select: { id: true, name: true } }) : [],
    employeeIds.length ? prisma.employee.findMany({ where: { id: { in: employeeIds } }, select: { id: true, fullNameAr: true, fullName: true } }) : [],
    userLabels.length ? prisma.user.findMany({ where: { id: { in: userLabels } }, select: { id: true, name: true } }) : [],
    orderIds.length ? prisma.salesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, invoiceNumber: true } }) : [],
    orderIds.length ? prisma.purchaseOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, orderNumber: true } }) : [],
    voucherIds.length ? prisma.treasuryTransaction.findMany({ where: { id: { in: voucherIds } }, select: { id: true, voucherNumber: true } }) : [],
    companyIds.length ? prisma.company.findMany({ where: { id: { in: companyIds } }, select: { id: true, name: true } }) : [],
  ]);

  for (const row of treasuries) names[row.id] = row.name;
  for (const row of customers) names[row.id] = row.name;
  for (const row of suppliers) names[row.id] = row.name;
  for (const row of products) names[row.id] = row.name;
  for (const row of employees) names[row.id] = row.fullNameAr || row.fullName || row.id;
  for (const row of users) names[row.id] = row.name || row.id;
  for (const row of salesOrders) if (row.invoiceNumber) names[row.id] = row.invoiceNumber;
  for (const row of purchaseOrders) if (row.orderNumber) names[row.id] = row.orderNumber;
  for (const row of vouchers) if (row.voucherNumber) names[row.id] = row.voucherNumber;
  for (const row of companies) names[row.id] = row.name;
  return names;
}


/** The document number (or name) each audit row points at, keyed by record id. */
async function resolveRecordRefs(rows: Array<{ entity: string; entityId: string | null }>): Promise<Map<string, string>> {
  const idsOf = (entity: string) =>
    Array.from(new Set(rows.filter((row) => row.entity === entity && row.entityId).map((row) => row.entityId as string)));
  const map = new Map<string, string>();
  const collect = (found: Array<{ id: string; label: string | null }>) => {
    for (const row of found) if (row.label) map.set(row.id, row.label);
  };
  const tasks: Array<Promise<void>> = [];

  const orderIds = idsOf("SalesOrder");
  if (orderIds.length) {
    tasks.push(
      prisma.salesOrder
        .findMany({ where: { id: { in: orderIds } }, select: { id: true, invoiceNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.invoiceNumber })))),
    );
  }
  const purchaseIds = idsOf("PurchaseOrder");
  if (purchaseIds.length) {
    tasks.push(
      prisma.purchaseOrder
        .findMany({ where: { id: { in: purchaseIds } }, select: { id: true, orderNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.orderNumber })))),
    );
  }
  const voucherIds = idsOf("TreasuryTransaction");
  if (voucherIds.length) {
    tasks.push(
      prisma.treasuryTransaction
        .findMany({ where: { id: { in: voucherIds } }, select: { id: true, voucherNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.voucherNumber })))),
    );
  }
  const entryIds = idsOf("JournalEntry");
  if (entryIds.length) {
    tasks.push(
      prisma.journalEntry
        .findMany({ where: { id: { in: entryIds } }, select: { id: true, entryNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.entryNumber })))),
    );
  }
  const returnIds = idsOf("ReturnTransaction");
  if (returnIds.length) {
    tasks.push(
      prisma.returnTransaction
        .findMany({ where: { id: { in: returnIds } }, select: { id: true, returnNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.returnNumber })))),
    );
  }
  const settlementIds = idsOf("Settlement");
  if (settlementIds.length) {
    tasks.push(
      prisma.settlement
        .findMany({ where: { id: { in: settlementIds } }, select: { id: true, settlementNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.settlementNumber })))),
    );
  }
  const customerIds = idsOf("Customer");
  if (customerIds.length) {
    tasks.push(
      prisma.customer
        .findMany({ where: { id: { in: customerIds } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }
  const supplierIds = idsOf("Supplier");
  if (supplierIds.length) {
    tasks.push(
      prisma.supplier
        .findMany({ where: { id: { in: supplierIds } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }
  const investorIds = idsOf("Investor");
  if (investorIds.length) {
    tasks.push(
      prisma.investor
        .findMany({ where: { id: { in: investorIds } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }

  // Records the log holds that had no lookup at all, so their rows carried an
  // id where the office expects a name or a number.
  const users = idsOf("User");
  if (users.length) {
    tasks.push(
      prisma.user
        .findMany({ where: { id: { in: users } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }
  const products = idsOf("Product");
  if (products.length) {
    tasks.push(
      prisma.product
        .findMany({ where: { id: { in: products } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }
  const employees = idsOf("Employee");
  if (employees.length) {
    tasks.push(
      prisma.employee
        .findMany({ where: { id: { in: employees } }, select: { id: true, code: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.code })))),
    );
  }
  const machines = idsOf("Machine");
  if (machines.length) {
    tasks.push(
      prisma.machine
        .findMany({ where: { id: { in: machines } }, select: { id: true, serialNumber: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.serialNumber })))),
    );
  }
  const warehouses = idsOf("Warehouse");
  if (warehouses.length) {
    tasks.push(
      prisma.warehouse
        .findMany({ where: { id: { in: warehouses } }, select: { id: true, name: true } })
        .then((found) => collect(found.map((row) => ({ id: row.id, label: row.name })))),
    );
  }

  await Promise.all(tasks);
  return map;
}

/** The columns the audit log can be ordered by. */
const AUDIT_SORT_FIELDS = ["createdAt", "actorName", "action", "entity", "screen"] as const;

async function GET__raw(request: Request) {
  const user = await requirePageAccess("auditLog");
  if (!user) return authFailure(await requireAuth());

  const { searchParams } = new URL(request.url);
  const actorId = searchParams.get("actorId") ?? "";
  const entity = searchParams.get("entity") ?? "";
  const action = searchParams.get("action") ?? "";
  const screen = searchParams.get("screen") ?? "";
  const from = searchParams.get("from") ?? "";
  const to = searchParams.get("to") ?? "";
  const search = searchParams.get("q") ?? "";
  const pageSize = Math.min(Math.max(Number(searchParams.get("pageSize") ?? searchParams.get("limit") ?? 25) || 25, 10), 200);
  const page = Math.max(1, Number(searchParams.get("page") ?? 1) || 1);

  const where: Record<string, unknown> = {};
  if (actorId) where.actorId = actorId;
  if (entity) where.entity = entity;
  if (action) where.action = action;
  if (screen) where.screen = { contains: screen };
  if (search) {
    where.OR = [
      { entityId: { contains: search } },
      { actorName: { contains: search } },
      { screen: { contains: search } },
    ];
  }
  if (from || to) {
    const createdAt: Record<string, Date> = {};
    // The office filters by Cairo days and the server runs in UTC: parsing the
    // bare date on the server put the window two hours off (a 00:30 Cairo row
    // fell into the previous day). Anchor both ends to the Egypt day.
    if (from) createdAt.gte = startOfEgyptDay(new Date(`${from}T12:00:00Z`));
    if (to) createdAt.lt = new Date(startOfEgyptDay(new Date(`${to}T12:00:00Z`)).getTime() + 24 * 60 * 60 * 1000);
    where.createdAt = createdAt;
  }

  // Sorting is the whole set, not the page in hand: the order is applied before
  // the page window, and only a column this list offers is accepted.
  const sort = resolveSort(searchParams, AUDIT_SORT_FIELDS, { field: "createdAt", dir: "desc" });
  const orderBy = orderByOf(sort, {
    createdAt: { createdAt: "desc" },
    actorName: { actorName: "asc" },
    action: { action: "asc" },
    entity: { entity: "asc" },
    screen: { screen: "asc" },
  });

  const [rows, total, entities, actors] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.auditLog.count({ where }),
    prisma.auditLog.groupBy({ by: ["entity"], _count: { _all: true }, orderBy: { entity: "asc" } }),
    prisma.auditLog.groupBy({ by: ["actorId", "actorName"], _count: { _all: true }, orderBy: { actorId: "asc" }, take: 200 }),
  ]);

  // A row says «treasuryId: cmxw8x0ui…»; a person needs «خزينة تيست ١». The ids
  // that appear in the before/after snapshots are resolved in one pass per
  // table, and the sentence list is built once here so every screen shows the
  // same words.
  const names = await resolveRowNames(rows);
  // The office knows a record by its number (SO-2026-000012, PAY-2026-0003) or
  // its name, never by the id stored on the row. Resolve the page's ids in one
  // pass per table so the reader sees the number they can search for.
  const recordRefs = await resolveRecordRefs(rows);
  // The approval note lived in the ApprovalLog row, and skipping that row in the
  // audit hook (so an approval stopped appearing twice) took the note off the
  // screen with it: the run's update was there, «قفل كشف رواتب … مع القيد» was
  // not. The note is read from its own table and carried on the row it belongs
  // to, so nothing an accountant used to see is lost.
  const approvalIds = [...new Set(rows.map((row) => row.entityId).filter((id): id is string => Boolean(id)))];
  const approvalNotes = approvalIds.length
    ? await prisma.approvalLog.findMany({
        where: { entityId: { in: approvalIds }, notes: { not: null } },
        // entityId + createdAt: the note is looked up by entity and placed by
        // time, and the table grows with every approval. Indexed in
        // 20261226230000_approvallog_entity_index.
        select: { entityId: true, notes: true, createdAt: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  // The note belongs to the row that records the same moment, not to every row
  // that shares the entity: on a record with a create, an edit and an approval,
  // all three carried it, and a reader scanning row by row would think the note
  // belonged to the create. Each note goes to the closest row of its own entity.
  const noteByRowId = new Map<string, string>();
  for (const note of approvalNotes) {
    if (!note.notes) continue;
    let best: { id: string; distance: number } | null = null;
    for (const row of rows) {
      if (row.entityId !== note.entityId) continue;
      const distance = Math.abs(new Date(row.createdAt).getTime() - new Date(note.createdAt).getTime());
      if (!best || distance < best.distance) best = { id: row.id, distance };
    }
    if (!best) continue;
    const existing = noteByRowId.get(best.id);
    noteByRowId.set(best.id, existing ? `${existing} · ${note.notes}` : note.notes);
  }
  const readable = rows.map((row) => {
    // The snapshots are the record, not the answer. Sending them put a user
    // row's passwordHash, tokenVersion and displayPassword in the browser's
    // payload at every page size — the sentence below is built on the server,
    // and the raw snapshots stay here.
    const { before: _before, after: _after, ...rest } = row;
    void _before;
    void _after;
    return {
      ...rest,
      recordRef: auditRecordRef(row) ?? (row.entityId ? recordRefs.get(row.entityId) ?? null : null),
      changes: [
        ...describeAuditRow(row as never, { locale: "ar", names }),
        // The approval note is not a field change: it is what the approver wrote.
        ...(noteByRowId.has(row.id)
          ? [{ field: "approvalNote", label: "ملاحظة الاعتماد", from: "", to: noteByRowId.get(row.id) as string }]
          : []),
      ],
    };
  });

  // A batch reversal removes one expense per line, and each removal is its own
  // logged fact. The reader did one thing, so the log shows one row with its
  // lines instead of N rows that look unrelated.
  const withBatch = readable.map((row, index) => {
    const before = rows[index]?.before as { batchId?: unknown } | null | undefined;
    return {
      ...row,
      batchId: before && typeof before.batchId === "string" ? before.batchId : null,
    };
  });
  const grouped = groupBatchRows(withBatch);

  return NextResponse.json({
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
    rows: grouped,
    entities: entities.map((row) => ({ entity: row.entity, count: row._count._all })),
    actors: actors
      .filter((row) => row.actorId)
      .map((row) => ({ id: row.actorId, name: row.actorName, count: row._count._all })),
  });
}

export const GET = withApiErrors(GET__raw);
