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

    const contract = await auditTransaction(async (tx) => {
      const original = await tx.contract.findUnique({ where: { id }, select: { id: true, companyId: true, contractType: true, contractNumber: true, amountPaid: true, value: true, status: true, billingCycle: true, startDate: true, endDate: true, paymentMethod: true } });
      if (!original) throw Object.assign(new Error("العقد غير موجود"), { code: "P2025" });
      // A contract written before the schedule existed has no company to reverse
      // into; its recognition entry, if any, is in its own company anyway.
      const targetCompanyForReversal = original.companyId ?? "";
      const requestedPaid = amountPaid === undefined ? Number(original.amountPaid) : Number(amountPaid);
      if (!Number.isFinite(requestedPaid) || requestedPaid < 0 || requestedPaid > Number(value ?? original.value)) {
        throw Object.assign(new Error("المبلغ المدفوع غير صالح"), { code: "INVALID_CONTRACT_PAID_AMOUNT" });
      }
      if (requestedPaid < Number(original.amountPaid)) {
        throw Object.assign(new Error("تحصيلات العقد لا تُقلَّل بدون إذن استرداد"), { code: "CONTRACT_PAID_AMOUNT_DECREASE_NOT_ALLOWED" });
      }
      if (requestedPaid > Number(original.amountPaid)) {
        if (status === "TERMINATED") {
          throw Object.assign(new Error("أنهِ العقد قبل تسجيل تحصيلات إضافية"), { code: "COLLECTION_ON_TERMINATION" });
        }
        const targetCompanyId = companyId !== undefined ? companyId : original.companyId;
        if (!targetCompanyId) throw Object.assign(new Error("الشركة مطلوبة لتحصيل العقد"), { code: "COMPANY_REQUIRED" });
        if (original.companyId && targetCompanyId !== original.companyId) {
          throw Object.assign(new Error("الشركة لا تتغير بعد تحصيل على العقد"), { code: "COMPANY_LOCKED_BY_COLLECTION" });
        }
        await postTreasuryTransaction(tx, {
          companyId: targetCompanyId,
          direction: "IN",
          voucherType: "RECEIPT",
          amount: Number((requestedPaid - Number(original.amountPaid)).toFixed(2)),
          description: `تحصيل عقد ${original.contractNumber}`,
          partyType: original.contractType === "RENTAL" ? "RENTAL" : "MAINTENANCE_CONTRACT",
          contractId: original.id,
          createdBy: actor.id,
        });
      }
      if (status === "TERMINATED" && original.status === "ACTIVE") {
        const receipts = await tx.treasuryTransaction.findMany({
          where: { contractId: id, partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] }, voucherType: "RECEIPT", status: "POSTED", isDeleted: false, reversedTransactionId: null },
          select: { id: true },
        });
        for (const receipt of receipts) await reverseTreasuryTransaction(tx, receipt.id, actor.id, `إلغاء العقد ${original.contractNumber}`);
        updateData.amountPaid = 0;
      }
      if (machineIds) {
        await tx.contractMachine.deleteMany({ where: { contractId: id } });
      }

      const updated = await tx.contract.update({
        where: { id },
        data: {
          ...updateData,
          ...(machineIds && {
            machines: {
              create: machineIds.map((machineId: string) => ({
                machineId,
              })),
            },
          }),
        },
        include: {
          customer: true,
          company: true,
          machines: {
            include: { machine: true },
          },
          visits: true,
        },
      });

      // The schedule follows the contract. A contract that was recognised and
      // then changed — another value, another cycle, another term, or turned
      // from «آجل» to cash — has its old entry closed out with a reason and the
      // corrected one posted on top, so the receivable always says what the
      // contract says. Closing out the net first is what keeps a second edit
      // from reversing the first one twice.
      const scheduleChanged =
        value !== undefined || billingCycle !== undefined || startDate !== undefined || endDate !== undefined || paymentMethod !== undefined;
      const recognised = await tx.journalEntry.count({
        where: { referenceId: id, referenceType: { equals: CONTRACT_RECEIVABLE_REFERENCE, mode: "insensitive" } },
      });
      const scheduled = await tx.contractInstallment.count({ where: { contractId: id } });
      if (scheduleChanged && (recognised > 0 || scheduled > 0)) {
        if (recognised > 0) {
          await closeOutJournalEntries(tx, {
            referenceTypes: [CONTRACT_RECEIVABLE_REFERENCE],
            referenceId: id,
            companyId: updated.companyId ?? targetCompanyForReversal,
            reason: `تعديل العقد ${updated.contractNumber} — إعادة تقدير الإيجار المستحق`,
            reversalReferenceType: "CONTRACT_RECEIVABLE_REVERSAL",
          });
        }
        await tx.contractInstallment.deleteMany({ where: { contractId: id } });
        await postContractReceivable(tx, {
          id: updated.id,
          contractNumber: updated.contractNumber,
          companyId: updated.companyId,
          contractType: updated.contractType,
          paymentMethod: updated.paymentMethod,
          startDate: updated.startDate,
          endDate: updated.endDate,
          billingCycle: updated.billingCycle as "MONTHLY" | "QUARTERLY" | "HALF_YEARLY" | "YEARLY",
          value: Number(updated.value),
        });
      }
      return updated;
    });

    return NextResponse.json(contract);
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

    await auditTransaction(async (tx) => {
      const original = await tx.contract.findUnique({ where: { id }, select: { contractNumber: true } });
      if (!original) throw Object.assign(new Error("العقد غير موجود"), { code: "P2025" });
      const receipts = await tx.treasuryTransaction.findMany({
        where: { contractId: id, partyType: { in: ["MAINTENANCE_CONTRACT", "RENTAL"] }, voucherType: "RECEIPT", status: "POSTED", isDeleted: false, reversedTransactionId: null },
        select: { id: true },
      });
      for (const receipt of receipts) {
        await reverseTreasuryTransaction(tx, receipt.id, actor.id, `حذف العقد ${original.contractNumber} — ${reason}`);
      }
      // The contract's recognition entry does not die with the row: it is closed
      // out with a reversal carrying the reason, so the receivable it created
      // leaves the books the same way every other document's does.
      await closeOutJournalEntries(tx, {
        referenceTypes: [CONTRACT_RECEIVABLE_REFERENCE],
        referenceId: id,
        companyId: before.companyId ?? "",
        reason: `حذف العقد — ${reason}`,
        reversalReferenceType: "CONTRACT_RECEIVABLE_REVERSAL",
      });
      // The receipt and its reversal stay in the treasury as history. Detach
      // them (and other soft links) explicitly so the delete never depends on
      // how the foreign key was created in an older migration.
      await tx.treasuryTransaction.updateMany({ where: { contractId: id }, data: { contractId: null } });
      await tx.visit.updateMany({ where: { contractId: id }, data: { contractId: null } });
      // Claimed before the delete: the hook logs a write the moment it runs, so
      // claiming afterwards left two DELETE rows for one contract — one from the
      // hook, one from the line below.
      claimAudit("Contract");
      await tx.contract.delete({ where: { id } });
      await recordAudit(tx, {
        entity: "Contract",
        entityId: id,
        action: "DELETE",
        before,
        after: { reason, receiptsReversed: receipts.length },
      });
    });
    return NextResponse.json({ message: "تم حذف العقد" });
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
