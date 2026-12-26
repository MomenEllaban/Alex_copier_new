p = 'src/app/(dashboard)/service-requests/page.tsx'
s = open(p, encoding='utf-8').read()

# 1) state for the server's numbers
old_state = '''  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
'''
new_state = '''  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;
  // The route answers the page and the four cards together, so the numbers under
  // the cards always add up to the rows beneath them.
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState({ total: 0, open: 0, urgent: 0, resolved: 0 });
'''
assert s.count(old_state) == 1
s = s.replace(old_state, new_state)

# 2) fetchData sends the filters and reads the server's numbers
old_fetch = '''  const fetchData = async () => {
    const revision = requestRevision.current;
    try {
      const [reqRes, custRes, engRes, machineRes] = await Promise.all([
        fetch("/api/service-requests", { cache: "no-store" }),'''
new_fetch = '''  // Every filter on this screen is a clause of the query, not a pass over rows
  // the browser already received: an engineer's browser must not receive another
  // engineer's requests at all, and a page of 25 must not cost the whole table.
  const listQuery = (extra: Record<string, string> = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({
      status: statusFilter,
      priority: priorityFilter,
      engineer: engineerFilter,
      q: search,
      scope,
      from: dateFrom,
      to: dateTo,
      ...extra,
    })) {
      if (value) params.set(key, value);
    }
    return params.toString();
  };

  const fetchData = async () => {
    const revision = requestRevision.current;
    try {
      const query = listQuery({ page: String(page), pageSize: String(PAGE_SIZE) });
      const [reqRes, custRes, engRes, machineRes] = await Promise.all([
        fetch(`/api/service-requests?${query}`, { cache: "no-store" }),'''
assert s.count(old_fetch) == 1
s = s.replace(old_fetch, new_fetch)

old_store = '''      if (revision === requestRevision.current) {
        setRequests(Array.isArray(requestsData) ? requestsData : []);
        setLoadError("");
      }'''
new_store = '''      if (revision === requestRevision.current) {
        const pageData = requestsData as {
          items?: ServiceRequest[];
          total?: number;
          stats?: { total: number; open: number; urgent: number; resolved: number };
        };
        // A bare array is the route's unpaged shape; keep reading it so an older
        // response in flight cannot blank the table.
        setRequests(Array.isArray(requestsData) ? requestsData : pageData.items ?? []);
        setTotal(Array.isArray(requestsData) ? requestsData.length : pageData.total ?? 0);
        if (!Array.isArray(requestsData) && pageData.stats) setStats(pageData.stats);
        setLoadError("");
      }'''
assert s.count(old_store) == 1
s = s.replace(old_store, new_store)

# 3) replace the browser-side filtering with the server's page
start = s.index('  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1);')
end = s.index('  const exportRequests = () => ({')
new_block = '''  const hasActiveFilters = scope !== "" || statusFilter !== "" || priorityFilter !== "" || (!isEngineer && engineerFilter !== "") || dateFrom !== "" || dateTo !== "" || search !== "";
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = requests;

'''
s = s[:start] + new_block + s[end:]

# 4) the export follows the same filters, over every matching row rather than the page
old_export_head = '''  const exportRequests = () => ({
    headers: ['''
new_export_head = '''  const exportRequests = async () => ({
    headers: ['''
assert s.count(old_export_head) == 1
s = s.replace(old_export_head, new_export_head)

old_rows = '''    rows: filtered.map((req) => ['''
new_rows = '''    // The export is the filtered set, not the 25 rows on screen: it asks the
    // route for every matching row with the same clauses.
    rows: (await (async () => {
      const res = await fetch(`/api/service-requests?${listQuery()}`, { cache: "no-store" });
      const data = await res.json().catch(() => null);
      return Array.isArray(data) ? (data as ServiceRequest[]) : [];
    })()).map((req) => ['''
assert s.count(old_rows) == 1
s = s.replace(old_rows, new_rows)

# 5) empty state, export disable, pagination total
s = s.replace('getExport={exportRequests} disabled={filtered.length === 0}',
              'getExport={exportRequests} disabled={total === 0}')
s = s.replace('totalItems={filtered.length}', 'totalItems={total}')

open(p, 'w', encoding='utf-8').write(s)
print('page patched')
