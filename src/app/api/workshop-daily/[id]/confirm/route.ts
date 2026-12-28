import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { AccountingError } from "@/lib/accounting/journal";
import { confirmWorkshopMovement } from "@/lib/workshop/daily-confirm-service";
import { previewDailyConfirm } from "@/lib/workshop/preview-daily-confirm";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

/**
 * Confirm a workshop movement, or show what confirming it will book.
 *
 * The save itself lives in the service, so the window before it runs the same
 * function inside a transaction that is thrown away and shows the entry, the
 * expense row and the cashbox figure the save writes.
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const actor = await requireRole(...FINANCE_ROLES);
  if (!actor) {
    const authed = await requireAuth();
    return NextResponse.json(
      { error: "التأكيد للمحاسب أو المدير فقط", code: "CONFIRM_FORBIDDEN" },
      { status: authed ? 403 : 401 },
    );
  }
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const who = actor as { id: string; name?: string | null };

  if (body?.action === "preview") {
    try {
      return NextResponse.json(await previewDailyConfirm({ id, actor: who }));
    } catch (error) {
      if (error instanceof AccountingError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
      }
      return NextResponse.json(
        { error: "تعذر تجهيز معاينة التأكيد. لم يتغير شيء.", code: "PREVIEW_FAILED" },
        { status: 500 },
      );
    }
  }

  try {
    const result = await confirmWorkshopMovement({ id, actor: who });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
    }
    console.error("[workshop-daily/confirm] failed:", error);
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
