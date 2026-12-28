import { withApiErrors } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { requireAuth, requireRole } from "@/lib/auth-helpers";
import { AccountingError } from "@/lib/accounting/journal";
import { reverseWorkshopMovement } from "@/lib/workshop/daily-reverse-service";
import { previewDailyReverse } from "@/lib/workshop/preview-daily-reverse";

const FINANCE_ROLES = ["ACCOUNTANT", "GENERAL_MANAGER", "COMPANY_MANAGER"] as const;

/**
 * Cancel a confirmed workshop-daily movement without erasing it.
 *
 * The original row stays exactly as it was and a second row of the opposite
 * direction, same amount and same category cancels it, carrying the reason the
 * accountant typed. Nothing is deleted: the day's book still shows what was
 * taken and what was put back, and the movement cannot be reversed twice.
 */
async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const actor = await requireRole(...FINANCE_ROLES);
    if (!actor) {
      const authed = await requireAuth();
      return NextResponse.json(
        { error: "عكس الحركة للمحاسب أو المدير فقط", code: "REVERSE_FORBIDDEN" },
        { status: authed ? 403 : 401 },
      );
    }
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const reason = String((body as { reason?: unknown }).reason ?? "").trim();
    if (!reason) {
      return NextResponse.json(
        { error: "سبب عكس الحركة مطلوب", code: "REASON_REQUIRED" },
        { status: 400 },
      );
    }

    const who = actor as { id: string; name?: string | null };

    // The window before the cancellation: the same save, run inside a
    // transaction it throws away, so the cancelling row and the reversed entry
    // it shows are the ones the save writes.
    if ((body as { action?: unknown })?.action === "preview") {
      try {
        return NextResponse.json(await previewDailyReverse({ id, reason, actor: who }));
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
        }
        console.error("[workshop-daily/reverse] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الإلغاء. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    try {
      const result = await reverseWorkshopMovement({ id, reason, actor: who });
      return NextResponse.json(result);
    } catch (error) {
      if (error instanceof AccountingError) {
        return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
      }
      throw error;
    }
  } catch {
    return NextResponse.json({ error: "تعذر عكس الحركة. أعد المحاولة.", code: "FAILED" }, { status: 500 });
  }
}

export const POST = withApiErrors(POST__raw);
