import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { AccountingError } from "@/lib/accounting/journal";
import { reverseOpeningBalances } from "@/lib/accounting/opening-reverse-service";
import { previewOpeningReverse } from "@/lib/accounting/preview-opening-reverse";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { auditTransaction } from "@/lib/audit";

/**
 * Undo an opening-balances posting.
 *
 * A manager can post opening balances with numbers he is still checking, and
 * change them later without touching the database by hand. The reversal does
 * three things in one transaction: it writes the mirror entry (so the books
 * carry both the posting and its reversal), it puts every customer card, both
 * ledgers, every treasury and every shelf back where the posting found them,
 * and it leaves the original entry untouched as history. The screen then opens
 * again for a fresh posting.
 */

const REVERSAL_ROLES = new Set(["GENERAL_MANAGER", "COMPANY_MANAGER", "ACCOUNTANT"]);

async function POST__raw(request: Request) {
  const actor = await requireAction("companies", "edit");
  if (!actor) return authFailure(await requireAuth());

  const body = await request.json().catch(() => ({}));
  const companyId = typeof body?.companyId === "string" ? body.companyId : "";
  if (!companyId) {
    return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
  }
  if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
    return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
  }
  if (!REVERSAL_ROLES.has(String(actor.role ?? ""))) {
    return NextResponse.json(
      {
        error: "عكس الأرصدة الافتتاحية متاح للمدير العام أو مدير الشركة أو المحاسب.",
        code: "MANAGER_ONLY",
      },
      { status: 403 },
    );
  }

  // The window before the reversal: it runs this same reversal inside a
  // transaction it throws away, so the counts and the mirror entry it shows are
  // the ones the save writes.
  if (body?.action === "preview") {
    try {
      const preview = await previewOpeningReverse({ companyId });
      return NextResponse.json(preview);
    } catch (error) {
      if (error instanceof AccountingError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
      }
      console.error("[opening-balances/reverse] preview failed:", error);
      return NextResponse.json(
        { error: "تعذر تجهيز معاينة العكس. لم يتغير شيء.", code: "PREVIEW_FAILED" },
        { status: 500 },
      );
    }
  }

  try {
    const result = await reverseOpeningBalances({ companyId });

    // The change log has to show the reversal against the company and the
    // person who did it: the automatic row carries neither inside a
    // transaction, and a reversal nobody can trace is not a control.
    await prisma.auditLog.create({
      data: {
        entity: "JournalEntry",
        entityId: result.reversalEntryId,
        action: "CREATE",
        companyId,
        actorId: (actor as { id?: string }).id ?? null,
        actorName: (actor as { name?: string }).name ?? null,
        actorRole: String((actor as { role?: string }).role ?? "") || null,
        screen: "POST /api/opening-balances/reverse",
        after: {
          reversedEntryId: result.reversedEntryId,
          reversedEntryNumber: result.reversedEntryNumber,
          customers: result.customers,
          suppliers: result.suppliers,
          treasuries: result.treasuries,
          stockRows: result.stockRows,
        },
      },
    });

    return NextResponse.json({ ok: true, ...result }, { status: 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
    }
    console.error("[opening-balances/reverse] failed:", error);
    return NextResponse.json(
      { error: "تعذر عكس الأرصدة الافتتاحية. لم يتغير شيء.", code: "REVERSAL_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
