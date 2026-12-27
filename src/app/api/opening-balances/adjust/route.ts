import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAction, requireAuth } from "@/lib/auth-helpers";
import { authFailure, withApiErrors } from "@/lib/api-errors";
import { AccountingError } from "@/lib/accounting/journal";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { adjustOpeningBalance, OPENING_ADJUST_REF } from "@/lib/accounting/opening-adjust-service";
import { previewOpeningAdjust } from "@/lib/accounting/preview-opening-adjust";

export { OPENING_ADJUST_REF };

/**
 * Correct one line of a posted opening balance.
 *
 * Before this, the only way to fix a figure typed on the opening-balances
 * screen was to reverse the whole entry and post everything again: one wrong
 * customer meant reversing the customers, the suppliers, the tills and the
 * shelves together, and re-typing numbers nobody had questioned. The
 * accountant asked for a path that fixes the one line.
 *
 * So a correction posts a second, small entry for the difference only. The
 * original entry is never edited or deleted — it stays in the journal as
 * history, and the correction points back at it — and the line it touches is
 * moved by the same difference, so the card, the ledger, the trial balance and
 * the treasury all keep reading the same number.
 *
 * Stock is deliberately not corrected here: a quantity is not a figure, it
 * moves with a stock movement, and changing it from this screen would leave
 * the shelf and the movement history disagreeing. The refusal names the screen
 * that does it properly.
 */

const KINDS = new Set(["CUSTOMER", "SUPPLIER", "TREASURY", "STOCK"]);

async function POST__raw(request: Request) {
  /**
   * Set once the request names an attempt id, so a race that slips past the
   * pre-check can still answer with the entry the winner made.
   */
  let idempotent: { companyId: string; clientRequestId: string } | null = null;
  try {
    const actor = await requireAction("companies", "edit");
    if (!actor) return authFailure(await requireAuth());

    const body = await request.json().catch(() => ({}));
    const companyId = typeof body?.companyId === "string" ? body.companyId : "";
    const kind = String(body?.kind ?? "").toUpperCase();
    const refId = typeof body?.refId === "string" ? body.refId : "";
    const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
    const newAmount = Number(body?.newAmount);
    const clientRequestId =
      typeof body?.clientRequestId === "string" && body.clientRequestId.trim()
        ? body.clientRequestId.trim()
        : null;
    // What the screen showed the accountant when he opened the dialog. The
    // difference is always computed from the balance as it stands at save time,
    // never from this figure; but if the balance moved since his screen was
    // drawn, he is told so instead of quietly correcting by a number he never
    // saw.
    const expectedCurrent =
      body?.expectedCurrent === undefined || body?.expectedCurrent === null
        ? null
        : Number(body?.expectedCurrent);
    if (clientRequestId && companyId) idempotent = { companyId, clientRequestId };

    if (!companyId) {
      return NextResponse.json({ error: "اختر الشركة أولاً.", code: "COMPANY_REQUIRED" }, { status: 400 });
    }
    if (!canActOnCompany(actor as CompanyScopedActor, companyId)) {
      return NextResponse.json({ error: "لا تملك صلاحية على هذه الشركة.", code: "FORBIDDEN" }, { status: 403 });
    }
    if (!KINDS.has(kind) || !refId) {
      return NextResponse.json(
        { error: "السطر المطلوب تصحيحه غير محدد. اختر السطر من الشاشة تاني.", code: "INVALID_LINE" },
        { status: 400 },
      );
    }
    if (!Number.isFinite(newAmount)) {
      return NextResponse.json({ error: "الرصيد الصحيح لازم يكون رقم.", code: "INVALID_AMOUNT" }, { status: 400 });
    }
    if (reason.length < 3) {
      return NextResponse.json(
        { error: "اكتب سبب التصحيح — التصحيح بيسجّل قيد في اليومية، ولازم يبقى واضح ليه.", code: "REASON_REQUIRED" },
        { status: 400 },
      );
    }
    if (kind === "STOCK") {
      return NextResponse.json(
        {
          error:
            "تصحيح المخزون الافتتاحي بيتعمل من شاشة تسوية المخزون، لأن الكمية بتتحرك بحركة مخزون مش برقم في قيد — ولو غيّرناها من هنا، الرصيد على الرف وحكاية الحركة يختلفوا.",
          code: "STOCK_CORRECTION_ELSEWHERE",
        },
        { status: 409 },
      );
    }

    // The window before the correction: the same save, run inside a transaction
    // that is thrown away, so the difference and the entry it shows are the
    // ones the save writes.
    if (body?.action === "preview") {
      try {
        const preview = await previewOpeningAdjust({
          companyId,
          kind: kind as "CUSTOMER" | "SUPPLIER" | "TREASURY",
          refId,
          newAmount,
          expectedCurrent,
        });
        return NextResponse.json(preview);
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 409 });
        }
        console.error("[opening-balances/adjust] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة التصحيح. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const date = body?.date ? new Date(String(body.date)) : new Date();
    if (Number.isNaN(date.getTime())) {
      return NextResponse.json({ error: "تاريخ التصحيح غير صالح.", code: "INVALID_DATE" }, { status: 400 });
    }

    const result = await adjustOpeningBalance({
      companyId,
      kind: kind as "CUSTOMER" | "SUPPLIER" | "TREASURY",
      refId,
      newAmount,
      expectedCurrent,
      date,
      clientRequestId,
    });

    const repeated = Boolean((result as { duplicateRequest?: boolean }).duplicateRequest);
    return NextResponse.json({ ok: true, ...result }, { status: repeated ? 200 : 201 });
  } catch (error) {
    if (error instanceof AccountingError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
    }
    // Two identical submits can both pass the pre-check and race to insert. The
    // unique index on the attempt id makes one of them lose, and the loser
    // answers with the winner's entry instead of failing or posting twice.
    const raced = idempotent as { companyId: string; clientRequestId: string } | null;
    if ((error as { code?: string })?.code === "P2002" && raced) {
      const line = await prisma.openingBalanceLine.findFirst({
        where: { companyId: raced.companyId, clientRequestId: raced.clientRequestId },
        select: { entryId: true },
      });
      if (line) {
        const entry = await prisma.journalEntry.findUnique({
          where: { id: line.entryId },
          select: { entryNumber: true },
        });
        return NextResponse.json(
          { ok: true, duplicateRequest: true, entryId: line.entryId, entryNumber: entry?.entryNumber ?? "" },
          { status: 200 },
        );
      }
    }
    console.error("[opening-balances/adjust] POST failed:", error);
    return NextResponse.json(
      { error: "تعذر تسجيل التصحيح. لم يتسجل شيء.", code: "ADJUST_FAILED" },
      { status: 500 },
    );
  }
}

export const POST = withApiErrors(POST__raw);
