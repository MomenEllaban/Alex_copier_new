import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { AccountingError } from "@/lib/accounting/journal";
import { rejectWorkshopMovement } from "@/lib/workshop/daily-reject-service";
import { previewDailyReject } from "@/lib/workshop/preview-daily-reject";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(...FINANCE_ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "الرفض للمحاسب أو المدير فقط", code: "REJECT_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }
    const who = { id: (actor as { id?: string }).id ?? "" };
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const rejectReason = typeof body.rejectReason === "string" ? body.rejectReason.trim() : "";

    // The window before the rejection: the same save, run inside a transaction
    // it throws away. A rejection books nothing, and the window says so.
    if (body?.action === "preview") {
      try {
        return NextResponse.json(await previewDailyReject({ id, rejectReason, actor: who }));
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
        }
        console.error("[workshop-daily/reject] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الرفض. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    try {
      const result = await rejectWorkshopMovement({ id, rejectReason, actor: who });
      return NextResponse.json(result);
    } catch (error) {
      if (error instanceof AccountingError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
      }
      throw error;
    }
  } catch {
    return NextResponse.json({ error: "تعذر تنفيذ العملية. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
