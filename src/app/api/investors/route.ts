import { withApiErrors, authFailure } from "@/lib/api-errors";
import { zeroMonthlyProfitWarning } from "@/lib/investor-warnings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { buildInvestorStatement } from "@/lib/investor-statement";
import { createInvestor } from "@/lib/investors/create-investor";
import { previewCreateInvestor } from "@/lib/investors/preview-create-investor";
import { contributionTypeOf, type ContributionType } from "@/lib/investors/capital-posting";
import { canActInTreasuryCompany, reportCompanyIds, type CompanyScopedActor } from "@/lib/company-scope";
import { AccountingError } from "@/lib/accounting/journal";

export const dynamic = "force-dynamic";

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? parseFloat(value) : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const allowedCompanyIds = reportCompanyIds(user as CompanyScopedActor);
    // Search and company filter run in the database: the list used to arrive
    // whole and get filtered in the browser.
    const params = request ? new URL(request.url).searchParams : new URLSearchParams();
    const q = (params.get("q") ?? "").trim();
    const companyId = (params.get("companyId") ?? "").trim();
    const investors = await prisma.investor.findMany({
      where: {
        ...(allowedCompanyIds === null ? {} : { companyId: { in: allowedCompanyIds } }),
        ...(companyId ? { companyId } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: "insensitive" as const } },
                { phone: { contains: q } },
              ],
            }
          : {}),
      },
      include: {
        distributions: {
          include: { cycle: { select: { id: true, cycleDate: true, notes: true } } },
          orderBy: { createdAt: "desc" },
        },
        company: { select: { id: true, name: true, nameAr: true } },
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
      orderBy: { createdAt: "desc" },
    });
    const enriched = investors.map((inv) => {
      const statement = buildInvestorStatement(
        {
          ...inv,
          companyName: inv.company?.nameAr || inv.company?.name || null,
        },
        inv.distributions,
        inv.treasuryTransactions,
      );
      const cleanInv = { ...inv } as Record<string, unknown>;
      delete cleanInv.ownershipPct;
      return {
        ...cleanInv,
        totalProfits: statement.totalProfits,
        totalPaid: statement.totalPaid,
        profitBalance: statement.balance,
        lastPaymentDate: statement.lastPaymentDate,
        lastPaymentAmount: statement.lastPaymentAmount,
      };
    });
    return NextResponse.json(enriched);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("investors", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json();

    // name required
    if (typeof body.name !== "string" || body.name.trim() === "") {
      return NextResponse.json({ error: "اسم المستثمر مطلوب", code: "NAME_REQUIRED" }, { status: 400 });
    }

    // company required + must exist
    const companyId = body.companyId != null ? String(body.companyId) : "";
    if (!companyId) {
      return NextResponse.json({ error: "لازم تحدد الشركة اللي المستثمر تابع ليها", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    // NOTE: email intentionally NOT accepted/used (requirement: no email).
    const investedAmount = Math.max(0, num(body.investedAmount, 0));
    // Profit sharing is agreed as a monthly amount per investor (no ownership
    // percentage). Zero is allowed — capital-only investor — and answered with a
    // warning instead of an error, because the record itself is valid.
    const monthlyProfit = Math.max(0, num(body.monthlyProfit, 0));

    // How the capital is recorded: cash that reached the box, or an opening
    // balance for money spent on the business before the system existed. The
    // old tick box still answers when the screen sends no type, so older callers
    // keep their behaviour.
    const requestedType = contributionTypeOf(body.contributionType);
    const contributionType: ContributionType = investedAmount > 0
      ? requestedType ?? (body.postCapitalReceipt === false ? "NONE" : "CASH")
      : "NONE";

    // The capital receipt moves real money, so the treasury it lands in is the
    // accountant's choice, never a silent default: recording 10,000 of capital
    // into the company's own cash box is a mistake nobody sees until the
    // reconciliation. Asked for before the transaction so the answer is a
    // plain 400 instead of a rollback.
    let capitalTreasuryId: string | null = null;
    if (investedAmount > 0 && contributionType === "CASH") {
      const requestedTreasuryId = typeof body.treasuryId === "string" ? body.treasuryId.trim() : "";
      if (!requestedTreasuryId) {
        return NextResponse.json(
          { error: "اختر الخزينة اللي رأس المال دخلها، أو اختار «مساهمة بدون خزينة (رصيد افتتاحي)» لو الفلوس مش موجودة في الخزينة.", code: "TREASURY_REQUIRED" },
          { status: 400 }
        );
      }
      const capitalTreasury = await prisma.treasury.findFirst({
        where: { id: requestedTreasuryId, companyId },
        select: { id: true },
      });
      if (!capitalTreasury) {
        return NextResponse.json(
          { error: "الخزينة المختارة مش تابعة للشركة دي.", code: "TREASURY_NOT_FOUND" },
          { status: 400 }
        );
      }
      capitalTreasuryId = capitalTreasury.id;
    }

    const draft = {
      name: body.name.trim(),
      phone: body.phone != null && String(body.phone).trim() !== "" ? String(body.phone).trim() : null,
      companyId,
      investedAmount,
      monthlyProfit,
      contributionType,
      treasuryId: capitalTreasuryId,
      actorId: actor.id,
    };

    // The window before the save: the same record and the same receipt inside a
    // transaction it throws away, so the treasury and the amount it names are the
    // ones the money will land as.
    if (body.action === "preview") {
      try {
        return NextResponse.json(await previewCreateInvestor(draft));
      } catch (error) {
        console.error("[investors] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة المستثمر. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 }
        );
      }
    }

    const investor = await createInvestor(draft);
    // The warning list stays off the response when there is nothing to warn
    // about: the screen asks for it by name, and an empty array there used to
    // read as "something is wrong" on older callers.
    const { warnings, ...record } = investor;
    return NextResponse.json(warnings.length ? { ...record, warnings } : record, { status: 201 });
  } catch (error) {
    // A missing account is the accountant's to fix, and the message names it.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    console.error("[investors] POST failed:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
