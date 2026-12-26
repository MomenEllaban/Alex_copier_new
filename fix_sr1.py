p = 'src/app/api/service-requests/route.ts'
s = open(p, encoding='utf-8').read()

start = s.index('async function GET__raw() {')
end = s.index('async function POST__raw(request: Request) {')

new_get = '''async function GET__raw(request: Request) {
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
    const statusFilter = (params.get("status") ?? "").trim();
    const priorityFilter = (params.get("priority") ?? "").trim();
    const engineerFilter = (params.get("engineer") ?? "").trim();
    const search = (params.get("q") ?? "").trim();
    const scope = (params.get("scope") ?? "").trim();
    const from = (params.get("from") ?? "").trim();
    const to = (params.get("to") ?? "").trim();

    const OPEN_STATUSES = ["NEW", "ASSIGNED", "VISITED", "REASSIGNED", "NOT_RESOLVED"];
    const URGENT_PRIORITIES = ["URGENT", "EMERGENCY"];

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
          orderBy: { createdAt: "desc" },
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
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(serviceRequests);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

'''
s = s[:start] + new_get + s[end:]
open(p, 'w', encoding='utf-8').write(s)
print('route rewritten')
