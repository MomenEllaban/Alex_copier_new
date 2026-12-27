import { NextResponse } from "next/server";
import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { canViewCompanyReport, type CompanyScopedActor } from "@/lib/company-scope";
import { renderExpenseBatchHtml } from "@/lib/expense-batch-print";

/**
 * A whole «مصروف» batch on one sheet.
 *
 * One save writes one voucher per line, and each line prints its own voucher.
 * This is the operation's own paper: every line, its voucher number, the total,
 * and the box the money left — so the sheet matches the one save the accountant
 * made, not several unrelated vouchers.
 */
async function GET__raw(request: Request, { params }: { params: Promise<{ batchId: string }> }) {
  const user = await requirePageAccess("finance");
  if (!user) {
    const authed = await requireAuth();
    return authFailure(authed);
  }

  const { batchId } = await params;
  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";

  const rows = await prisma.expense.findMany({
    where: { batchId },
    include: {
      treasury: { select: { name: true } },
      company: { select: { name: true, nameAr: true, address: true, phone: true, taxNumber: true } },
      payer: { select: { name: true } },
      expenseCategory: { select: { name: true } },
      treasuryTransaction: { select: { voucherNumber: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  if (rows.length === 0) {
    return NextResponse.json(
      { error: "الدفعة المطلوبة غير موجودة. ربما تم حذفها أو تغير مرجعها.", code: "NOT_FOUND" },
      { status: 404 },
    );
  }
  const companyId = rows[0].companyId;
  if (companyId && !canViewCompanyReport(user as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "هذه الدفعة تخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
  }

  const html = renderExpenseBatchHtml({
    lang,
    batchId,
    date: rows[0].date,
    company: rows[0].company,
    treasuryName: rows[0].treasury?.name ?? "",
    createdByName: rows[0].payer?.name ?? null,
    lines: rows.map((row) => ({
      category: row.expenseCategory?.name ?? row.category ?? "",
      description: row.description ?? "",
      amount: Number(row.amount ?? 0),
      voucherNumber: row.treasuryTransaction?.voucherNumber ?? null,
    })),
  });

  return new NextResponse(html, {
    status: 200,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export const GET = withApiErrors(GET__raw);
