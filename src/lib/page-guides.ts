/**
 * Which explanation each screen's «شرح الصفحة» button opens.
 *
 * A screen can open more than one. «الأرصدة الافتتاحية» carries the guide about
 * the screen as a whole and the one about a customer's opening balance —
 * «رصيد العميل: تسجيله كرصيد افتتاحي وتصحيحه» — because that is the part an
 * accountant arrives looking for. The first id in the list is the one that
 * opens; the rest sit as switches at the top of the popup.
 *
 * Every id here has to exist in both locales of guides-content;
 * tests/lib/page-guides.test.ts holds that line.
 */
export const PAGE_GUIDES: Record<string, string | string[]> = {
  "/sales": "regular-sale",
  "/customers": "customer-payments",
  "/returns": "returns",
  "/purchases": "purchases",
  "/accounts": "chart-of-accounts",
  // The screen as a whole, and the part an accountant usually comes for.
  "/accounts/opening-balances": ["customer-opening-balance", "opening-balances"],
  "/audit-log": "audit-log",
  "/accounting/journal": "journal-entries",
  "/companies": "company-archive",
  "/inventory": "inventory",
  "/treasury": "treasury",
  "/suppliers": "suppliers",
  "/investors": "investors",
  "/hr/payroll": "payroll",
  "/reports": "reports",
  "/reports/contracts": "contract-margin-estimate",
  "/reports/engineers": "report-engineers",
  "/reports/cash": "cash-position-report",
  "/reports/inspection": "report-inspection",
  "/reports/warranties": "report-warranties",
  "/reports/satisfaction": "report-satisfaction",
  "/reports/investors": "report-investors",
  "/reports/negative-stock": "report-negative-stock",
  "/settings": "settings",
  "/machines": "machines",
  "/contracts": "contracts",
  "/service-requests": "service-requests",
  "/engineers": "engineers",
  "/hr/employees": "employees",
  "/hr/attendance": "attendance",
  "/hr/leaves": "leaves",
  "/expenses": "expenses",
  "/settlements": "settlements",
  "/users": "users",
  "/warehouses": "warehouses",
  "/products": "products",
  "/trade-ins": "trade-ins",
  "/workshop": "workshop",
  "/treasury/receipt": "treasury-receipt",
  "/error-reports": "error-reports",
  "/inventory/settings": "inventory-settings",
  "/workshop-daily": "workshop-daily",
  "/hr": "hr-dashboard",
  "/hr/departments": "hr-departments",
  "/treasury/payment": "treasury-payment",
  "/tests": "customer-tests",
  "/settings/roles": "roles",
  "/guides": "guides-page",
  "/": "dashboard",
};

/** The guide ids a screen's help button opens, in order, first one open. */
export function pageGuideIds(pathname: string): string[] {
  const entry = PAGE_GUIDES[pathname.replace(/\/$/, "") || "/"];
  if (!entry) return [];
  return Array.isArray(entry) ? entry : [entry];
}
