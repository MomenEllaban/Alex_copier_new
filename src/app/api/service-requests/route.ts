import { nextDocumentNumber } from "@/lib/document-number";
import { withApiErrors, authFailure, invalidEnumResponse } from "@/lib/api-errors";
import { enumParam } from "@/lib/enum-filter";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifyServiceRequestCreated } from "@/lib/notifications";
import { traceError } from "@/lib/prisma-errors";
import { engineerRequestScope } from "@/lib/engineer-scope";
import { companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import type { Priority, RequestStatus } from "@/generated/prisma/client";
import { createServiceRequest } from "@/lib/service-requests/create-service-request";
import { previewCreateServiceRequest } from "@/lib/service-requests/preview-create-service-request";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("serviceRequests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const params = new URL(request?.url ?? "http://localhost/api/service-requests").searchParams;
    const role = (user as { role?: string }).role;
    // Engineers see only their own requests. The rule lives here, in the query:
    // the screen also hides other rows, but a browser filter is not a permission —
    // it would mean his browser receives rows he is not allowed to see.
    const engineerScope = await engineerRequestScope(user as never);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor);

    // The screen's filters, in the query instead of in the browser: «الكل» adds
    // no clause.
    const statusParam = enumParam("status", params.get("status"), ["NEW", "ASSIGNED", "VISITED", "RESOLVED", "NOT_RESOLVED", "REASSIGNED", "CLOSED"] as const);
    if (statusParam.invalid) return invalidEnumResponse(statusParam.invalid);
    const priorityParam = enumParam("priority", params.get("priority"), ["NORMAL", "IMPORTANT", "URGENT", "EMERGENCY"] as const);
    if (priorityParam.invalid) return invalidEnumResponse(priorityParam.invalid);
    const statusFilter = statusParam.value;
    const priorityFilter = priorityParam.value;
    const engineerFilter = (params.get("engineer") ?? "").trim();
    const search = (params.get("q") ?? "").trim();
    const scope = (params.get("scope") ?? "").trim();
    const from = (params.get("from") ?? "").trim();
    const to = (params.get("to") ?? "").trim();

    const OPEN_STATUSES: RequestStatus[] = ["NEW", "ASSIGNED", "VISITED", "REASSIGNED", "NOT_RESOLVED"];
    const URGENT_PRIORITIES: Priority[] = ["URGENT", "EMERGENCY"];

    const clauses: Record<string, unknown>[] = [];
    if (scopeCompanyId) clauses.push({ companyId: scopeCompanyId });
    if (engineerScope) clauses.push(engineerScope);
    if (statusFilter) clauses.push({ status: statusFilter });
    if (priorityFilter) clauses.push({ priority: priorityFilter });
    if (engineerFilter) clauses.push({ engineerId: engineerFilter });
    if (from || to) {
      clauses.push({
        createdAt: {
          ...(from ? { gte: new Date(`${from}T00:00:00+02:00`) } : {}),
          ...(to ? { lte: new Date(`${to}T23:59:59+02:00`) } : {}),
        },
      });
    }
    if (search) {
      clauses.push({
        OR: [
          { requestNumber: { contains: search, mode: "insensitive" } },
          { description: { contains: search, mode: "insensitive" } },
          { customer: { name: { contains: search, mode: "insensitive" } } },
          { machine: { serialNumber: { contains: search, mode: "insensitive" } } },
          { engineer: { name: { contains: search, mode: "insensitive" } } },
        ],
      });
    }
    // The scope the screen offers, each one a clause of its own.
    if (scope === "month") {
      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);
      clauses.push({ visits: { some: { visitedAt: { gte: monthStart } } } });
    } else if (scope === "open" || scope === "urgent" || scope === "unassigned") {
      clauses.push({ status: { in: OPEN_STATUSES } });
      if (scope === "urgent") clauses.push({ priority: { in: URGENT_PRIORITIES } });
      if (scope === "unassigned") clauses.push({ engineerId: null });
    }
    const where = clauses.length ? { AND: clauses } : {};

    const include = {
      customer: true,
      location: true,
      machine: true,
      engineer: true,
      problems: true,
      visits: true,
    } as const;

    const rawPage = Number(params.get("page"));
    const rawSize = Number(params.get("pageSize"));
    if (Number.isFinite(rawPage) && rawPage > 0 && Number.isFinite(rawSize) && rawSize > 0) {
      const page = Math.floor(rawPage);
      const pageSize = Math.min(Math.floor(rawSize), 200);
      // The cards count the filtered set, so they add up to the rows under them.
      const [items, total, openCount, urgentCount, resolvedCount] = await Promise.all([
        prisma.serviceRequest.findMany({
          where,
          include,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.serviceRequest.count({ where }),
        prisma.serviceRequest.count({ where: { AND: [where, { status: { in: OPEN_STATUSES } }] } }),
        prisma.serviceRequest.count({
          where: { AND: [where, { status: { in: OPEN_STATUSES } }, { priority: { in: URGENT_PRIORITIES } }] },
        }),
        prisma.serviceRequest.count({ where: { AND: [where, { status: "RESOLVED" }] } }),
      ]);
      return NextResponse.json({
        items,
        total,
        page,
        pageSize,
        stats: { total, open: openCount, urgent: urgentCount, resolved: resolvedCount },
      });
    }

    const serviceRequests = await prisma.serviceRequest.findMany({
      where,
      include,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return NextResponse.json(serviceRequests);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("serviceRequests", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    // Who may create requests is decided by the permission matrix (requireAction
    // above). A second hard-coded role list used to reject accountants, who have
    // full permissions by owner decision, with a bare "ليس لديك صلاحية لهذا الإجراء." the UI showed
    // as a generic error.

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "بيانات الطلب غير صالحة", code: "INVALID_BODY" }, { status: 400 });
    }
    const companyDeniedEarly = crossCompanyResponse(
      actor as CompanyScopedActor,
      typeof (body as { companyId?: unknown }).companyId === "string" ? String((body as { companyId?: unknown }).companyId) : null,
    );
    if (companyDeniedEarly) return companyDeniedEarly;
    const { problems, ...rawData } = body as Record<string, unknown> & { problems?: unknown };
    // Whitelist the columns a client may set (never spread the raw body into Prisma).
    const str = (v: unknown) => (typeof v === "string" && v.trim() !== "" ? v : undefined);
    const data = {
      customerId: rawData.customerId as string,
      description: rawData.description as string,
      priority: str(rawData.priority),
      locationId: str(rawData.locationId),
      machineId: str(rawData.machineId),
      engineerId: str(rawData.engineerId),
      companyId: str(rawData.companyId),
    };

    const customerId = typeof data.customerId === "string" ? data.customerId : "";
    if (!customerId || !data.description || String(data.description).trim() === "") {
      return NextResponse.json({ error: "العميل ووصف المشكلة مطلوبان", code: "REQUEST_FIELDS_REQUIRED" }, { status: 400 });
    }
    const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود", code: "CUSTOMER_NOT_FOUND" }, { status: 400 });
    }
    if (data.priority && !["NORMAL", "IMPORTANT", "URGENT", "EMERGENCY"].includes(data.priority)) {
      return NextResponse.json({ error: "قيمة الأولوية غير صالحة", code: "INVALID_PRIORITY" }, { status: 400 });
    }
    if (data.machineId) {
      const machine = await prisma.machine.findUnique({ where: { id: data.machineId }, select: { id: true } });
      if (!machine) {
        return NextResponse.json({ error: "الجهاز غير موجود", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.locationId) {
      const location = await prisma.customerLocation.findUnique({ where: { id: data.locationId }, select: { id: true } });
      if (!location) {
        return NextResponse.json({ error: "الموقع غير موجود", code: "LOCATION_NOT_FOUND" }, { status: 400 });
      }
    }
    if (data.engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: data.engineerId }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // Requests belong to a company; the customer's own company comes before the
    // actor's, so a request filed for a customer lands in the right books.
    let resolvedCompanyId =
      typeof data.companyId === "string" && data.companyId !== "" ? data.companyId : null;
    if (!resolvedCompanyId) {
      const [lastContract, lastSale] = await Promise.all([
        prisma.contract.findFirst({ where: { customerId }, orderBy: { createdAt: "desc" }, select: { companyId: true } }),
        prisma.salesOrder.findFirst({ where: { customerId }, orderBy: { orderDate: "desc" }, select: { companyId: true } }),
      ]);
      resolvedCompanyId = lastContract?.companyId ?? lastSale?.companyId ?? null;
    }
    if (!resolvedCompanyId) resolvedCompanyId = (actor as { companyId?: string | null }).companyId ?? null;
    if (!resolvedCompanyId) {
      const firstCompany = await prisma.company.findFirst({ select: { id: true } });
      resolvedCompanyId = firstCompany?.id ?? null;
    }
    if (!resolvedCompanyId) {
      return NextResponse.json({ error: "لا توجد شركة مرتبطة بالطلب", code: "COMPANY_REQUIRED" }, { status: 400 });
    }

    const problemsList = Array.isArray(problems)
      ? (problems as { description: string }[]).filter((problem) => problem?.description)
      : [];

    const draft = {
      actorId: actor.id,
      customerId,
      description: String(data.description),
      priority: data.priority ?? null,
      locationId: data.locationId ?? null,
      machineId: data.machineId ?? null,
      engineerId: data.engineerId ?? null,
      companyId: resolvedCompanyId,
      problems: problemsList,
    };

    // The window before the save: the same function inside a transaction it
    // throws away, so the request number it shows is the one the save takes.
    if ((body as { action?: unknown })?.action === "preview") {
      try {
        return NextResponse.json(await previewCreateServiceRequest(draft));
      } catch (error) {
        console.error("[service-requests] preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الطلب. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const created = await createServiceRequest(draft);
    const serviceRequest = { ...created };

    // Business event: maintenance managers (+GM) must know a new request arrived.
    void notifyServiceRequestCreated({
      requestId: created.id,
      requestNumber: created.requestNumber,
      priority: created.priority as never,
      customerName: created.customerName ?? undefined,
      actorId: actor.id,
    }).catch(() => undefined);

    return NextResponse.json(
      {
        id: created.id,
        requestNumber: created.requestNumber,
        status: created.status,
        priority: created.priority,
        companyId: created.companyId,
        customerId,
        description: created.description,
        engineerId: data.engineerId ?? null,
        machineId: data.machineId ?? null,
        locationId: data.locationId ?? null,
        customer: created.customerName ? { name: created.customerName } : null,
        engineer: created.engineerName ? { name: created.engineerName } : null,
        machine: created.machineName ? { serialNumber: created.machineName } : null,
        problems: Array.from({ length: created.problems }, (_, index) => ({ id: `${created.id}-p${index}` })),
      },
      { status: 201 },
    );
  } catch (error) {
    const status = traceError("[service-requests:POST] create failed", error);
    return NextResponse.json({ error: "تعذر حفظ طلب الخدمة، راجع البيانات وحاول مرة أخرى", code: "SERVICE_REQUEST_CREATE_FAILED" }, { status });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
