import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { distributeInvestorProfit } from "@/lib/investors/distribute-profit";
import { previewDistributeProfit } from "@/lib/investors/preview-distribute-profit";
import { AccountingError } from "@/lib/accounting/journal";
import {
  canActInTreasuryCompany,
  reportCompanyIds,
  type CompanyScopedActor,
} from "@/lib/company-scope";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("investors");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const requestedCompanyId = new URL(request.url).searchParams.get("companyId");
    const actor = user as CompanyScopedActor;
    if (requestedCompanyId && !canActInTreasuryCompany(actor, requestedCompanyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    const allowedCompanyIds = requestedCompanyId ? [requestedCompanyId] : reportCompanyIds(actor);
    const cycles = await prisma.investorDistributionCycle.findMany({
      where:
        allowedCompanyIds === null
          ? undefined
          : {
              // Cycles saved after the companyId column carry it; older rows
              // (null) are still matched through their investors.
              OR: [
                { companyId: { in: allowedCompanyIds } },
                { companyId: null, distributions: { some: { investor: { companyId: { in: allowedCompanyIds } } } } },
              ],
            },
      include: {
        distributions: {
          include: { investor: { include: { company: { select: { id: true, name: true, nameAr: true } } } } },
        },
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json(cycles);
  } catch (error) {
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
    const { cycleDate, notes } = body;
    const companyId = body.companyId != null ? String(body.companyId).trim() : "";
    const totalProfit = Number(body.totalProfit);

    if (!companyId) {
      return NextResponse.json(
        { error: "لازم تحدد الشركة اللي التوزيع بيتحسب عليها", code: "COMPANY_REQUIRED" },
        { status: 400 }
      );
    }
    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }
    if (!canActInTreasuryCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (!Number.isFinite(totalProfit) || totalProfit <= 0) {
      return NextResponse.json(
        { error: "إجمالي الربح لازم يكون رقم أكبر من صفر", code: "INVALID_TOTAL_PROFIT" },
        { status: 400 }
      );
    }
    const cycleDateValue = new Date(cycleDate);
    if (!cycleDate || Number.isNaN(cycleDateValue.getTime())) {
      return NextResponse.json({ error: "تاريخ التوزيع غير صالح", code: "INVALID_CYCLE_DATE" }, { status: 400 });
    }

    const draft = {
      companyId,
      cycleDate: cycleDateValue,
      totalProfit: Number(totalProfit),
      notes: typeof notes === "string" && notes.trim() ? notes.trim() : null,
    };

    // The window before the save: the same function inside a transaction it throws
    // away, so each investor's share is the one the save records.
    if (body?.action === "preview") {
      try {
        return NextResponse.json(await previewDistributeProfit(draft));
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
        }
        console.error("[investors/distributions] preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة التوزيع. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const result = await distributeInvestorProfit(draft);
    return NextResponse.json(
      {
        id: result.cycleId,
        cycleDate: result.cycleDate,
        totalProfit: result.totalProfit,
        unallocatedProfit: 0,
        totalMonthlyProfit: result.totalMonthlyProfit,
        distributions: result.shares.map((share) => ({
          investorId: share.investorId,
          amount: share.amount,
          investor: { name: share.investorName },
        })),
      },
      { status: 201 },
    );

  } catch (error) {
    // A refusal the save makes on purpose (the same month twice, no investor with
    // an agreed share) is the useful sentence: it says what to do next, not that
    // the add failed.
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
