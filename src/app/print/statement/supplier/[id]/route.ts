import { NextResponse } from "next/server";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { prisma } from "@/lib/prisma";
import { loadSupplierStatement } from "@/lib/supplier-statement-server";
import { buildSupplierStatementPrintHtml } from "@/lib/supplier-statement";

/**
 * A supplier statement as its own page.
 *
 * The statement had no address: printing it built the sheet in the browser and
 * pushed it into a hidden frame, and asking for /print/statement/supplier/<id>
 * answered 404 — there was only a customer and a treasury page. The sheet is
 * built here, from the same loader the list, the voucher screen and the purchase
 * form read, so the paper carries the numbers the screens show.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("suppliers");
  if (!actor) {
    const authed = await requireAuth();
    return refuse(authed ? "ليس لديك صلاحية لعرض كشف المورد." : "انتهت جلستك أو لم تسجل الدخول.", authed ? 403 : 401);
  }
  const { id } = await params;
  const url = new URL(request.url);
  const locale = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const loaded = await loadSupplierStatement(id, locale);
  if (!loaded) return refuse("المورد غير موجود.", 404);
  if (loaded.supplier.companyId && !canActOnCompany(actor as CompanyScopedActor, loaded.supplier.companyId)) {
    return refuse("هذا المورد ليس ضمن شركتك.", 403);
  }

  const company = loaded.supplier.companyId
    ? await prisma.company.findUnique({
        where: { id: loaded.supplier.companyId },
        select: { name: true, nameAr: true, address: true, phone: true, email: true, taxNumber: true, tradeRegister: true },
      })
    : null;

  const html = buildSupplierStatementPrintHtml(
    loaded.supplier.name,
    company,
    loaded.statement,
    new Date().toISOString(),
    locale,
  );
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

function refuse(message: string, status: number) {
  return new NextResponse(
    `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف حساب المورد</title></head>
<body style="font-family:system-ui,sans-serif;padding:32px;color:#334155"><p>${message}</p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}
