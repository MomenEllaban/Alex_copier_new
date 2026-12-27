import { withApiErrors, authFailure } from "@/lib/api-errors";
import { readOverdraftConfirmation } from "@/lib/treasury-funds";
import { NextResponse } from "next/server";
import { crossCompanyResponse } from "@/lib/company-guard";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { canActOnCompany, companyScopeFilter, type CompanyScopedActor } from "@/lib/company-scope";
import { egyptDayEnd, egyptDayStart } from "@/lib/datetime";
import {
  ensureDefaultTreasury,
  postTreasuryTransaction,
  TreasuryError,
  validateTreasuryForCompany,
} from "@/lib/treasury";

export const dynamic = "force-dynamic";

async function GET__raw(request: Request) {
  try {
    const user = await requirePageAccess("finance");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { searchParams } = new URL(request.url);
    const scopeCompanyId = companyScopeFilter(user as CompanyScopedActor, searchParams.get("companyId"));
    // The period belongs to the query, not to the loaded page: a report that
    // filtered in the browser only ever covered the rows that had been fetched.
    const from = (searchParams.get("from") ?? "").trim();
    const to = (searchParams.get("to") ?? "").trim();
    const dateFilter = from || to
      ? {
          date: {
            ...(from ? { gte: egyptDayStart(from) } : {}),
            ...(to ? { lte: egyptDayEnd(to) } : {}),
          },
        }
      : {};
    // The company, the category and the search belong to the query too: they
    // ran in the browser over whatever page had been fetched, so the list, its
    // totals, its paging and its export each described a different set of rows
    // (audit 2.2). «الكل» stays the default: an empty filter adds no clause.
    const filterCompanyId = (searchParams.get("filterCompanyId") ?? "").trim();
    const categoryId = (searchParams.get("categoryId") ?? "").trim();
    const search = (searchParams.get("q") ?? "").trim();
    const filterClauses: Record<string, unknown>[] = [];
    if (filterCompanyId) filterClauses.push({ companyId: filterCompanyId });
    if (categoryId) filterClauses.push({ expenseCategoryId: categoryId });
    if (search) {
      filterClauses.push({
        OR: [
          { description: { contains: search, mode: "insensitive" } },
          { category: { contains: search, mode: "insensitive" } },
          { company: { name: { contains: search, mode: "insensitive" } } },
          { expenseCategory: { name: { contains: search, mode: "insensitive" } } },
        ],
      });
    }
    const where = {
      ...(scopeCompanyId ? { companyId: scopeCompanyId } : {}),
      ...dateFilter,
      ...(filterClauses.length ? { AND: filterClauses } : {}),
    };
    // A paged request gets the page, its total and the sum of the filtered set;
    // an unpaged one still gets the array, so every other caller is unaffected.
    const rawPage = Number(searchParams.get("page"));
    const rawSize = Number(searchParams.get("pageSize"));
    const paged = Number.isFinite(rawPage) && rawPage > 0 && Number.isFinite(rawSize) && rawSize > 0;
    if (paged) {
      const page = Math.floor(rawPage);
      const pageSize = Math.min(Math.floor(rawSize), 200);
      const [items, total, sum] = await Promise.all([
        prisma.expense.findMany({
          where,
          include: {
            company: true,
            payer: { select: { id: true, name: true } },
            expenseCategory: { select: { id: true, name: true } },
            treasury: { select: { id: true, name: true, code: true } },
            treasuryTransaction: {
              select: {
                id: true,
                partyType: true,
                investorId: true,
                isDeleted: true,
                status: true,
                treasury: { select: { id: true, name: true, code: true } },
              },
            },
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        prisma.expense.count({ where }),
        prisma.expense.aggregate({ where, _sum: { amount: true } }),
      ]);
      // The two cards read the same filtered set, so they are counted here and
      // not over the page in hand.
      const todayStart = egyptDayStart(new Date().toISOString().slice(0, 10));
      const todayEnd = egyptDayEnd(new Date().toISOString().slice(0, 10));
      const monthStart = egyptDayStart(`${new Date().toISOString().slice(0, 7)}-01`);
      const [todayAgg, monthAgg] = await Promise.all([
        prisma.expense.aggregate({ where: { ...where, date: { gte: todayStart, lte: todayEnd } }, _sum: { amount: true } }),
        prisma.expense.aggregate({ where: { ...where, date: { gte: monthStart } }, _sum: { amount: true } }),
      ]);
      return NextResponse.json({
        items,
        total,
        page,
        pageSize,
        sum: Number(sum._sum.amount ?? 0),
        todaySum: Number(todayAgg._sum.amount ?? 0),
        monthSum: Number(monthAgg._sum.amount ?? 0),
      });
    }
    const expenses = await prisma.expense.findMany({
      where,
      include: {
        company: true,
        payer: { select: { id: true, name: true } },
        expenseCategory: { select: { id: true, name: true } },
        treasury: { select: { id: true, name: true, code: true } },
        treasuryTransaction: {
          select: {
            id: true,
            partyType: true,
            investorId: true,
            isDeleted: true,
            status: true,
            treasury: { select: { id: true, name: true, code: true } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    return NextResponse.json(expenses);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  /** Set once the request names a client id, so a race answers like a repeat. */
  let idempotentKey: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("finance", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const companyId = typeof body.companyId === "string" ? body.companyId : "";
    const companyDenied = crossCompanyResponse(actor as CompanyScopedActor, companyId);
    if (companyDenied) return companyDenied;
    // A repeated save must not pay the money out twice: the same form sends the same
    // id, and the second attempt gets the expense the first one already made.
    const clientRequestId =
      typeof body.clientRequestId === "string" && body.clientRequestId.trim() ? body.clientRequestId.trim().slice(0, 120) : "";
    const categoryId = typeof body.categoryId === "string" ? body.categoryId : null;
    const category = typeof body.category === "string" ? body.category.trim() : "";
    const description = typeof body.description === "string" ? body.description.trim() : "";
    const amount = Number(body.amount);

    // One message that says "check the fields" without naming any leaves the
    // person guessing. Each missing field gets its own sentence.
    if (!companyId) {
      return NextResponse.json({ error: "الشركة مطلوبة.", code: "VALIDATION_FAILED", field: "companyId" }, { status: 400 });
    }
    if (!category) {
      return NextResponse.json({ error: "نوع المصروف مطلوب — اكتب الفئة (مثلاً: تشغيل، إيجار، صيانة).", code: "VALIDATION_FAILED", field: "category" }, { status: 400 });
    }
    if (!description) {
      return NextResponse.json({ error: "وصف المصروف مطلوب.", code: "VALIDATION_FAILED", field: "description" }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "المبلغ لازم يكون رقم أكبر من صفر.", code: "VALIDATION_FAILED", field: "amount" }, { status: 400 });
    }

    const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true } });
    if (!company) {
      return NextResponse.json({ error: "الشركة غير موجودة", code: "COMPANY_NOT_FOUND" }, { status: 400 });
    }

    if (clientRequestId) {
      idempotentKey = { companyId, clientRequestId };
      const already = await prisma.expense.findFirst({
        where: idempotentKey,
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
    }

    if (categoryId) {
      const cat = await prisma.expenseCategory.findUnique({ where: { id: categoryId }, select: { id: true, companyId: true } });
      if (!cat) {
        return NextResponse.json({ error: "الفئة غير موجودة", code: "CATEGORY_NOT_FOUND" }, { status: 400 });
      }
      if (cat.companyId !== companyId) {
        return NextResponse.json({ error: "الفئة لا تخص الشركة المختارة", code: "CATEGORY_COMPANY_MISMATCH" }, { status: 400 });
      }
    }

    const expense = await auditTransaction(async (tx) => {
      let resolvedTreasuryId: string | null =
        typeof body.treasuryId === "string" && body.treasuryId ? body.treasuryId : null;

      resolvedTreasuryId = await validateTreasuryForCompany(tx, resolvedTreasuryId, companyId);

      if (!resolvedTreasuryId) {
        const def = await ensureDefaultTreasury(tx, companyId);
        resolvedTreasuryId = def.id;
      }

      const created = await tx.expense.create({
        data: {
          companyId,
          clientRequestId: idempotentKey ? idempotentKey.clientRequestId : null,
          treasuryId: resolvedTreasuryId,
          categoryId: categoryId || null,
          category,
          description,
          amount,
          paidBy: actor.id,
        },
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });

      if (resolvedTreasuryId) {
        await postTreasuryTransaction(tx, {
          companyId,
          treasuryId: resolvedTreasuryId,
          direction: "OUT",
          voucherType: "PAYMENT",
          amount,
          // Same rule as the batch and the edit: the voucher is dated with the
          // expense's own date.
          transactionDate: created.date,
          description: `مصروف (${category}): ${description}`,
          partyType: "EXPENSE",
          expenseCategoryId: categoryId || null,
          expenseId: created.id,
          createdBy: actor.id,
          skipSideEffects: true,
          // A treasury may go below zero only when the person accepted it and
          // wrote why. The expenses screen already asks for both and retries
          // with them; refusing here made that dialog pointless, because no
          // expense could ever be recorded from a treasury that was short.
          allowNegativeOverride: readOverdraftConfirmation(body).confirmInsufficientBalance,
          ...readOverdraftConfirmation(body),
        });
      }

      return created;
    });
    return NextResponse.json(expense, { status: 201 });
  } catch (error) {
    // Two identical submits can both pass the check above and race to insert. The
    // unique index lets one through; the loser answers with the expense that won.
    if (idempotentKey && (error as { code?: string })?.code === "P2002") {
      const already = await prisma.expense.findFirst({
        where: idempotentKey,
        include: {
          company: true,
          payer: { select: { id: true, name: true } },
          expenseCategory: { select: { id: true, name: true } },
          treasury: { select: { id: true, name: true, code: true } },
        },
      });
      if (already) {
        return NextResponse.json({ ...already, duplicateRequest: true }, { status: 200 });
      }
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: traceError("[expenses:POST] create failed", error) });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
