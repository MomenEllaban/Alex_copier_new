import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canActInTreasuryCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { buildInvestorStatement, buildInvestorStatementPrintHtml } from "@/lib/investor-statement";

/**
 * An investor statement as its own page.
 *
 * The statement had no address: printing it built the sheet in the browser and
 * pushed it into a tab opened after an await, and a tab with no document in it
 * printed a blank page. The sheet is built here, from the same investor record
 * and the same builder the statement window uses, so the paper carries the
 * numbers the screen shows.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("investors");
  if (!actor) {
    const authed = await requireAuth();
    return refuse(authed ? "ليس لديك صلاحية لعرض كشف المستثمر." : "انتهت جلستك أو لم تسجل الدخول.", authed ? 403 : 401);
  }

  const { id } = await params;
  const url = new URL(request.url);
  const locale = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const investor = await prisma.investor.findUnique({
    where: { id },
    include: {
      company: { select: { id: true, name: true, nameAr: true } },
      distributions: {
        include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
        orderBy: { createdAt: "desc" },
      },
      treasuryTransactions: {
        where: { status: "POSTED" },
        select: {
          id: true,
          voucherNumber: true,
          voucherType: true,
          direction: true,
          amount: true,
          transactionDate: true,
          description: true,
          status: true,
          reversedTransactionId: true,
          treasuryId: true,
          treasury: { select: { id: true, name: true, type: true } },
          createdAt: true,
        },
        orderBy: { transactionDate: "desc" },
      },
    },
  });
  if (!investor) return refuse("المستثمر غير موجود.", 404);
  if (!canActInTreasuryCompany(actor as CompanyScopedActor, investor.companyId)) {
    return refuse("هذا المستثمر ليس ضمن شركتك.", 403);
  }

  const statement = buildInvestorStatement(
    {
      ...investor,
      companyName: investor.company?.nameAr || investor.company?.name || null,
    },
    investor.distributions,
    investor.treasuryTransactions,
    undefined,
    locale,
  );

  const company = investor.companyId
    ? await prisma.company.findUnique({
        where: { id: investor.companyId },
        select: { name: true, nameAr: true, address: true, phone: true, email: true, taxNumber: true, tradeRegister: true },
      })
    : null;

  const html = buildInvestorStatementPrintHtml(statement, company, new Date().toISOString(), locale);
  return new NextResponse(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
  });
}

function refuse(message: string, status: number) {
  return new NextResponse(
    `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>كشف حساب المستثمر</title></head>
<body style="font-family:system-ui,sans-serif;padding:32px;color:#334155"><p>${message}</p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}
