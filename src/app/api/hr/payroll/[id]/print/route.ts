import { withApiErrors, authFailure } from "@/lib/api-errors";
import { prisma } from "@/lib/prisma";
import { requireAuth, requirePageAccess } from "@/lib/auth-helpers";
import { scopedRecord } from "@/lib/services/hr/company-scope";
import { buildPayrollPrintHtml } from "@/lib/payroll-print";

/**
 * A payroll sheet as its own printable document.
 *
 * The screen used to build the sheet in the browser and write it into a window
 * opened after an await, which is the one thing a popup blocker reliably stops:
 * the tab opened on about:blank and printed nothing (#9 could never be seen). The
 * sheet is a real page now, so the print button is a link and the browser prints
 * it like every other document.
 */
async function GET__raw(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePageAccess("hrPayroll");
  if (!actor) return authFailure(await requireAuth());

  const { id } = await params;
  // A period can be printed for one company or for several at once; the ids
  // travel together in the segment, and each one is scoped before it is read.
  const ids = decodeURIComponent(id).split(",").map((value) => value.trim()).filter(Boolean);
  if (ids.length === 0) return new Response("كشف الرواتب غير موجود", { status: 404 });

  const runs = [];
  for (const runId of ids) {
    const scoped = await scopedRecord(actor, "كشف الرواتب", () =>
      prisma.payrollRun.findUnique({ where: { id: runId }, select: { id: true, companyId: true } }),
    );
    if ("response" in scoped) return scoped.response;
    runs.push(runId);
  }

  const loaded = await prisma.payrollRun.findMany({
    where: { id: { in: runs } },
    include: {
      Period: true,
      Company: {
        select: {
          id: true, name: true, nameAr: true,
          address: true, phone: true, email: true, taxNumber: true, tradeRegister: true,
        },
      },
      Items: {
        include: {
          Employee: {
            select: {
              id: true,
              code: true,
              fullName: true,
              fullNameAr: true,
              baseSalary: true,
              Department: { select: { name: true, nameAr: true } },
              JobTitle: { select: { title: true, titleAr: true } },
            },
          },
          Components: true,
        },
        orderBy: [{ Employee: { code: "asc" } }],
      },
    },
  });
  if (loaded.length === 0) return new Response("كشف الرواتب غير موجود", { status: 404 });

  const lang = new URL(request.url).searchParams.get("lang") === "en" ? "en" : "ar";
  // One sheet per company, in a stable order, exactly as the screen prints them.
  const ordered = [...loaded].sort((a, b) => {
    const an = a.Company?.nameAr || a.Company?.name || "";
    const bn = b.Company?.nameAr || b.Company?.name || "";
    return an.localeCompare(bn, "ar");
  });
  const html = buildPayrollPrintHtml(ordered as never, lang);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}

export const GET = withApiErrors(GET__raw);
