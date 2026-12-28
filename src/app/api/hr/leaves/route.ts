import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setAuditReason } from "@/lib/audit-context";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import type { CompanyScopedActor } from "@/lib/company-scope";
import { notifyLeaveRequested, notifyLeaveReviewed } from "@/lib/hr/hr-notifications";
import { Prisma } from "@/generated/prisma/client";
import { enumFilter } from "@/lib/enum-filter";
import { LEAVE_STATUSES } from "@/lib/hr/hr-statuses";
import { reviewLeave, LEAVE_BALANCE_BY_CATEGORY } from "@/lib/hr/review-leave";
import { previewReviewLeave } from "@/lib/hr/preview-review-leave";
import { previewCreateLeave } from "@/lib/hr/preview-create-leave";
import { AccountingError } from "@/lib/accounting/journal";
import {
  crossCompanyResponse,
  employeeNotInCompanyResponse,
  findEmployeeForActor,
  hrCompanyListFilter,
} from "@/lib/services/hr/company-scope";

export const dynamic = "force-dynamic";


/** «يوم واحد», «يومان», «5 أيام» — a day count the way Arabic reads it. */
function daysLabel(days: number): string {
  if (days === 1) return "يوم واحد";
  if (days === 2) return "يومان";
  const rounded = Math.round(days * 100) / 100;
  if (Number.isInteger(rounded) && rounded >= 3 && rounded <= 10) return `${rounded} أيام`;
  return `${rounded} يوماً`;
}

async function GET__raw(request: Request) {
  try {
    const actor = await requirePageAccess("hrLeaves");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const { searchParams } = new URL(request.url);
    // A query that names another company is refused out loud; the list filter
    // below would otherwise narrow it to the actor's own company and the screen
    // would show company1's rows while the header said company2.
    const denied = crossCompanyResponse(actor as CompanyScopedActor, searchParams.get("companyId"));
    if (denied) return denied;
    const employeeId = searchParams.get("employeeId");
    const status = enumFilter(searchParams.get("status"), LEAVE_STATUSES);

    const where: Prisma.LeaveRequestWhereInput = {};
    const scopeCompanyId = hrCompanyListFilter(actor, searchParams.get("companyId"));
    if (scopeCompanyId) where.Employee = { companyId: scopeCompanyId };
    if (employeeId) where.employeeId = employeeId;
    if (status) where.status = status;

    const leaves = await prisma.leaveRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        Employee: {
          select: {
            id: true,
            fullName: true,
            fullNameAr: true,
            code: true,
            companyId: true,
            userId: true,
            annualLeaveBalance: true,
          },
        },
      },
    });

    return NextResponse.json(leaves);
  } catch (error) {
    console.error("GET /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function POST__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "add");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { employeeId, category, startDate: startStr, endDate: endStr, reason } = body;

    if (!employeeId || !startStr || !endStr) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    // The employee must be one the actor may act for.
    const employee = await findEmployeeForActor(actor, employeeId);
    if (!employee) return employeeNotInCompanyResponse();

    const startDate = new Date(startStr);
    const endDate = new Date(endStr);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
      return NextResponse.json({ error: "تاريخ بداية أو نهاية الإجازة غير صالح" }, { status: 400 });
    }
    const diffTime = Math.abs(endDate.getTime() - startDate.getTime());
    const daysCount = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;

    // Check overlap
    const existing = await prisma.leaveRequest.findFirst({
      where: {
        employeeId,
        status: { in: ["PENDING", "APPROVED"] },
        OR: [
          { startDate: { lte: endDate }, endDate: { gte: startDate } },
        ],
      },
    });

    if (existing) {
      return NextResponse.json({ error: "يوجد طلب إجازة متداخل مع هذه الفترة" }, { status: 400 });
    }

    // The window before the request is written: which balance the days come off,
    // what it reads now, and what it reads once approved.
    if (body.preview === true) {
      return NextResponse.json(
        await previewCreateLeave({
          employeeId,
          category: category || "ANNUAL",
          startDate,
          endDate,
          daysCount,
        }),
      );
    }

    const leaveRequest = await prisma.leaveRequest.create({
      data: {
        employeeId,
        category: category || "ANNUAL",
        startDate,
        endDate,
        daysCount,
        reason: reason || "",
        status: "PENDING",
      },
      include: {
        Employee: { select: { id: true, fullName: true, fullNameAr: true, userId: true } },
      },
    });

    notifyLeaveRequested({
      employeeId: leaveRequest.employeeId,
      employeeName: leaveRequest.Employee.fullNameAr || leaveRequest.Employee.fullName,
      leaveType: category || "ANNUAL",
      startDate: startDate.toISOString().slice(0, 10),
      endDate: endDate.toISOString().slice(0, 10),
      totalDays: daysCount,
      actorId: actor.id,
    }).catch(() => {});

    return NextResponse.json(leaveRequest, { status: 201 });
  } catch (error) {
    console.error("POST /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

async function PATCH__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }

    const body = await request.json();
    const { id, action, rejectReason } = body;

    if (!id || !["approve", "reject"].includes(action)) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }

    const leaveRequest = await prisma.leaveRequest.findUnique({
      where: { id },
      include: {
        Employee: {
          select: {
            id: true,
            userId: true,
            fullName: true,
            fullNameAr: true,
            companyId: true,
            annualLeaveBalance: true,
            sickLeaveBalance: true,
            emergencyLeaveBalance: true,
          },
        },
      },
    });

    if (!leaveRequest || leaveRequest.status !== "PENDING") {
      return NextResponse.json({ error: "طلب الإجازة غير موجود أو تمت مراجعته بالفعل" }, { status: 400 });
    }

    // The leave belongs to an employee of another company — refuse it.
    const denied = crossCompanyResponse(actor, leaveRequest.Employee.companyId);
    if (denied) return denied;

    const approved = action === "approve";
    const draft = {
      id,
      action: approved ? ("approve" as const) : ("reject" as const),
      actorId: actor.id,
      rejectReason: rejectReason || null,
    };

    // The window before the days are taken: the same approval inside a
    // transaction it throws away, so the balance before and after are the ones
    // the save writes.
    if (body.preview === true) {
      try {
        return NextResponse.json(await previewReviewLeave(draft));
      } catch (error) {
        if (error instanceof AccountingError) {
          return NextResponse.json({ error: error.message, code: error.code }, { status: error.status ?? 400 });
        }
        console.error("[hr/leaves] preview failed:", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة المراجعة. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const reviewed = await reviewLeave(draft);
    return NextResponse.json(reviewed.record);
  } catch (error) {
    console.error("PATCH /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: 500 });
  }
}

async function DELETE__raw(request: Request) {
  try {
    const actor = await requireAction("hrLeaves", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const body = await request.json().catch(() => ({}));
    const { id } = body;
    const cancelReason = typeof body?.reason === "string" ? body.reason.trim() : "";
    // A plain delete of a rejected or cancelled request asks why too; the answer
    // goes on the change-log row the delete writes.
    setAuditReason(cancelReason);
    if (typeof id !== "string" || !id) {
      return NextResponse.json({ error: "بعض البيانات المدخلة غير صحيحة أو ناقصة. راجع الحقول المشار إليها.", code: "VALIDATION_FAILED" }, { status: 400 });
    }
    const leave = await prisma.leaveRequest.findUnique({
      where: { id },
      include: { Employee: { select: { companyId: true } } },
    });
    if (!leave) {
      return NextResponse.json({ error: "طلب الإجازة غير موجود" }, { status: 404 });
    }
    // A rejected or cancelled request never touched a balance, so removing it
    // is a plain delete. Pending and approved requests keep their own paths
    // below, because an approved leave has to give its days back.
    if (leave.status === "REJECTED" || leave.status === "CANCELLED") {
      const denied = crossCompanyResponse(actor, leave.Employee.companyId);
      if (denied) return denied;
      await prisma.leaveRequest.delete({ where: { id } });
      return NextResponse.json({ message: "تم حذف الطلب" });
    }
    if (leave.status !== "PENDING" && leave.status !== "APPROVED") {
      return NextResponse.json(
        { error: "يمكن حذف الطلبات المعلّقة أو إلغاء الإجازات المقبولة فقط" },
        { status: 409 },
      );
    }
    const denied = crossCompanyResponse(actor, leave.Employee.companyId);
    if (denied) return denied;

    if (leave.status === "APPROVED") {
      // Reverse an approved leave: give the days back to the balance it was taken from.
      const balanceField =
        leave.category === "ANNUAL"
          ? "annualLeaveBalance"
          : leave.category === "SICK"
            ? "sickLeaveBalance"
            : leave.category === "EMERGENCY"
              ? "emergencyLeaveBalance"
              : null;
      await auditTransaction(async (tx) => {
        if (balanceField) {
          await tx.employee.update({
            where: { id: leave.employeeId },
            data: { [balanceField]: { increment: leave.daysCount } },
          });
        }
        // The request is cancelled, not erased: the days go back to the balance
        // and the row stays in the log as «ملغاة» with the reason and the date,
        // so the month's leave total still adds up (T6).
        await tx.leaveRequest.update({
          where: { id },
          data: {
            status: "CANCELLED",
            rejectReason: cancelReason || "إلغاء إجازة مقبولة",
            approvedBy: actor.id,
            approvedAt: new Date(),
          },
        });
        await tx.approvalLog.create({
          data: {
            userId: actor.id,
            action: "REVERSE_LEAVE",
            entityType: "LeaveRequest",
            entityId: id,
            notes: `إلغاء إجازة مقبولة وإرجاع ${leave.daysCount} يوم للرصيد${cancelReason ? ` — السبب: ${cancelReason}` : ""}`,
          },
        });
      });
    } else {
      await prisma.leaveRequest.delete({ where: { id } });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/hr/leaves error:", error);
    return NextResponse.json({ error: "تعذر الحذف. السجل ما زال موجوداً.", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
export const PATCH = withApiErrors(PATCH__raw);
export const DELETE = withApiErrors(DELETE__raw);
