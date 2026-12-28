import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { rejectUnknownFields } from "@/lib/reject-unknown-fields";
import { prisma } from "@/lib/prisma";
import { auditTransaction, claimAudit, recordAudit } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { postTreasuryTransaction, reverseTreasuryTransaction, TreasuryError } from "@/lib/treasury";
import { canActOnCompany, type CompanyScopedActor } from "@/lib/company-scope";
import { canViewCompanyReport } from "@/lib/company-scope";
import { closeOutJournalEntries } from "@/lib/journal-reversal";
import { CONTRACT_RECEIVABLE_REFERENCE, allocateCollections, postContractReceivable } from "@/lib/contract-receivables";
import { deleteContract } from "@/lib/contracts/delete-contract";
import { previewDeleteContract } from "@/lib/contracts/preview-delete-contract";
import { updateContract } from "@/lib/contracts/update-contract";
import { previewUpdateContract } from "@/lib/contracts/preview-update-contract";

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("contracts");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const contract = await prisma.contract.findUnique({
      where: { id },
      include: {
        customer: true,
        machines: {
          include: { machine: true },
        },
        visits: true,
      },
    });

    if (!contract) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canActOnCompany(user as CompanyScopedActor, contract.companyId)) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }

    // The rent schedule travels with the contract: which cycles fall due, when,
    // and how much of each is still owed. What was collected is read from the
    // receipts themselves, oldest cycle first, so the panel can never show a
    // paid amount the treasury does not have.
    const [schedule, collected] = await Promise.all([
      prisma.contractInstallment.findMany({
        where: { contractId: id },
        orderBy: { sequence: "asc" },
        select: { sequence: true, dueDate: true, amount: true },
      }),
      prisma.treasuryTransaction.aggregate({
        where: {
          contractId: id,
          voucherType: "RECEIPT",
          status: "POSTED",
          isDeleted: false,
          reversedTransactionId: null,
        },
        _sum: { amount: true },
      }),
    ]);
    const collectedTotal = Math.round(Number(collected._sum.amount ?? 0) * 100) / 100;

    return NextResponse.json({
      ...contract,
      installments: allocateCollections(schedule, collectedTotal),
      collected: collectedTotal,
      scheduledTotal: Math.round(schedule.reduce((sum, row) => sum + row.amount, 0) * 100) / 100,
    });
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("contracts", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const before = await prisma.contract.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (before.companyId && !canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا العقد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const body = await request.json();
    const {
      machineIds,
      companyId,
      contractType,
      status,
      billingCycle,
      startDate,
      endDate,
      value,
      amountPaid,
      paymentMethod,
      visitLimit,
      costPerCopy,
      earlyTerminationFee,
      notes,
    } = body;

    // The window's flag, taken out before the column guard: left in the body it
    // was refused as an unknown field and the preview never ran.
    const { action } = body as { action?: unknown };

    const unknownField = rejectUnknownFields(body, [
      "machineIds",
      "companyId",
      "customerId",
      "treasuryId",
      "contractType",
      "status",
      "billingCycle",
      "startDate",
      "endDate",
      "value",
      "amountPaid",
      "paymentMethod",
      "visitLimit",
      "costPerCopy",
      "earlyTerminationFee",
      "notes",
    ]);
    if (unknownField) {
      return NextResponse.json(unknownField, { status: 400 });
    }

    const VALID_CONTRACT_TYPES = ["ARCHIVE", "RENTAL", "VISIT", "WARRANTY", "CONTRACT_REQUIRED", "MAINTENANCE_ONLY", "MAINTENANCE_AND_PARTS", "MAINTENANCE_AND_PRINTING"];
    const VALID_CONTRACT_STATUSES = ["ACTIVE", "EXPIRED", "TERMINATED", "SUSPENDED"];
    const VALID_BILLING_CYCLES = ["MONTHLY", "HALF_YEARLY", "QUARTERLY", "YEARLY"];
    const VALID_PAYMENT_METHODS = ["CASH", "CREDIT"];

    if (contractType !== undefined && !VALID_CONTRACT_TYPES.includes(contractType)) {
      return NextResponse.json({ error: "نوع العقد غير صالح", code: "INVALID_CONTRACT_TYPE" }, { status: 400 });
    }
    if (status !== undefined && !VALID_CONTRACT_STATUSES.includes(status)) {
      return NextResponse.json({ error: "حالة العقد غير صالحة", code: "INVALID_CONTRACT_STATUS" }, { status: 400 });
    }
    if (billingCycle !== undefined && !VALID_BILLING_CYCLES.includes(billingCycle)) {
      return NextResponse.json({ error: "دورة الفوترة غير صالحة", code: "INVALID_BILLING_CYCLE" }, { status: 400 });
    }

    const updateData: Record<string, unknown> = {};
    if (contractType !== undefined) updateData.contractType = contractType;
    if (status !== undefined) updateData.status = status;
    if (billingCycle !== undefined) updateData.billingCycle = billingCycle;
    if (companyId !== undefined) updateData.companyId = companyId || null;
    if (startDate !== undefined) updateData.startDate = new Date(startDate);
    if (endDate !== undefined) updateData.endDate = new Date(endDate);
    if (value !== undefined) updateData.value = Number(value);
    if (value !== undefined && (!Number.isFinite(Number(value)) || Number(value) < 0)) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "INVALID_CONTRACT_VALUE" }, { status: 400 });
    }
    // Cash collections are represented by linked treasury vouchers. Never
    // overwrite their aggregate from a form value during contract edits.
    if (paymentMethod !== undefined) updateData.paymentMethod = VALID_PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : undefined;
    if (visitLimit !== undefined) updateData.visitLimit = visitLimit != null ? Number(visitLimit) : null;
    if (costPerCopy !== undefined) updateData.costPerCopy = costPerCopy != null ? Number(costPerCopy) : null;
    if (earlyTerminationFee !== undefined) updateData.earlyTerminationFee = earlyTerminationFee != null ? Number(earlyTerminationFee) : null;
    if (notes !== undefined) updateData.notes = notes;

    if (Array.isArray(machineIds) && machineIds.length > 0) {
      const distinctMachines = new Set(machineIds as string[]);
      const foundMachines = await prisma.machine.count({ where: { id: { in: [...distinctMachines] } } });
      if (foundMachines !== distinctMachines.size) {
        return NextResponse.json({ error: "جهاز غير موجود في سجل الأجهزة", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
    }

    const draft = {
      id,
      actorId: (actor as { id?: string }).id ?? "",
      updateData,
      amountPaid,
      status: status as string | undefined,
      value,
      companyId: companyId as string | undefined,
      machineIds: Array.isArray(machineIds) ? (machineIds as string[]) : undefined,
      billingCycle,
      startDate,
      endDate,
      paymentMethod,
    };

    // The window before the save: the same function inside a transaction it throws
    // away, so the re-posted rent and the receipt it shows are the save's own.
    if (action === "preview") {
      try {
        return NextResponse.json(await previewUpdateContract(draft));
      } catch (error) {
        if (error instanceof TreasuryError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
        }
        console.error("[contracts/[id]] preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة التعديل. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const contract = await updateContract(draft);
    // Named fields, never the row itself.
    return NextResponse.json({
      id: contract.id,
      contractNumber: contract.contractNumber,
      value: contract.value,
      amountPaid: contract.amountPaid,
      status: contract.status,
      paymentMethod: contract.paymentMethod,
    });
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error) {
      const code = (error as Error & { code: string }).code;
      if (["INVALID_CONTRACT_PAID_AMOUNT", "CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED", "COLLECTION_ON_TERMINATION", "COMPANY_REQUIRED", "COMPANY_LOCKED_BY_COLLECTION"].includes(code)) {
        return NextResponse.json({ error: error.message, code }, { status: 400 });
      }
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[contracts:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("contracts", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const before = await prisma.contract.findUnique({ where: { id }, select: { id: true, companyId: true } });
    if (!before) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // The list is scoped to the reader's company; the single record must be too.
    if (before.companyId && !canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذا العقد يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    // A contract that collected money reverses its receipts, so the delete takes
    // a reason and the reason rides on the reversal and in the change log (T3).
    const body = await request.json().catch(() => ({} as { reason?: string }));
    // The window's flag for this handler: the delete's preview names the receipts
    // it reverses, so it is asked for before the reason and read here.
    const { action: deleteAction } = body as { action?: unknown };
    const reason = String((body as { reason?: string })?.reason ?? "").trim();
    if (reason.length < 3) {
      return NextResponse.json(
        {
          error: "اكتب سبب حذف العقد الأول (٣ حروف على الأقل) — السبب بيتكتب على السند العكسي وفي سجل التغييرات.",
          code: "REASON_REQUIRED",
          fieldErrors: { reason: "السبب مطلوب" },
        },
        { status: 400 },
      );
    }

    // The window before the delete: this one reverses receipts, so it is a money
    // action and the accountant sees how much comes back before he agrees.
    if (deleteAction === "preview") {
      const number = await prisma.contract.findUnique({ where: { id }, select: { contractNumber: true } });
      try {
        return NextResponse.json(
          await previewDeleteContract({
            id,
            companyId: before.companyId ?? "",
            actorId: (actor as { id?: string }).id ?? "",
            reason,
            contractNumber: number?.contractNumber ?? "",
          }),
        );
      } catch (error) {
        if (error instanceof TreasuryError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
        }
        console.error("[contracts] delete preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الحذف. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const removed = await deleteContract({
      id,
      companyId: before.companyId ?? "",
      actorId: (actor as { id?: string }).id ?? "",
      reason,
    });
    return NextResponse.json({
      message: "تم حذف العقد",
      contractNumber: removed.contractNumber,
      receiptsReversed: removed.receiptsReversed,
      receiptsTotal: removed.receiptsTotal,
      receivableClosed: removed.receivableClosed,
    });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2025") {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if (error instanceof TreasuryError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[contracts:DELETE] failed", error);
    return NextResponse.json({ error: "تعذر حذف العقد. العقد ما زال موجوداً — أعد المحاولة.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
