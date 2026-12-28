import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction, claimAudit, recordAudit } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { notifyServiceRequestAssigned, notifyServiceRequestStatusChanged } from "@/lib/notifications";
import { traceError } from "@/lib/prisma-errors";
import { isFullAccessRole } from "@/lib/permissions";
import { ownEngineerId } from "@/lib/engineer-scope";
import { canViewCompanyReport } from "@/lib/company-scope";
import { updateServiceRequest } from "@/lib/service-requests/update-service-request";
import { previewUpdateServiceRequest } from "@/lib/service-requests/preview-update-service-request";

async function getScopedRequest(id: string, user: { id: string; role?: string; companyId?: string | null; companyAccessIds?: string[] | null }) {
  const serviceRequest = await prisma.serviceRequest.findUnique({
    where: { id },
    include: {
      customer: true,
      location: true,
      machine: true,
      engineer: true,
      problems: true,
      visits: {
        include: { engineer: true },
        orderBy: { visitedAt: "desc" },
      },
    },
  });

  if (!serviceRequest) return { notFound: true as const };
  // A service request belongs to one company: an id from another company is a
  // miss, not a record to read.
  if (!canViewCompanyReport(user, serviceRequest.companyId)) return { notFound: true as const };
  // Engineers may only access requests assigned to them.
  if (user.role === "ENGINEER") {
    const engineer = await ownEngineerId(user.id);
    if (serviceRequest.engineerId !== engineer) return { forbidden: true as const };
  }
  return { serviceRequest };
}

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("serviceRequests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const result = await getScopedRequest(id, user as { id: string; role?: string; companyId?: string | null; companyAccessIds?: string[] | null });
    if ("notFound" in result) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    if ("forbidden" in result) {
      return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
    }

    return NextResponse.json(result.serviceRequest);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

const VALID_STATUSES = ["NEW", "ASSIGNED", "VISITED", "RESOLVED", "NOT_RESOLVED", "REASSIGNED", "CLOSED"];

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("serviceRequests", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const actorRole = (actor as { role?: string }).role;
    const { id } = await params;
    const body = await request.json();

    const existing = await prisma.serviceRequest.findUnique({ where: { id } });
    if (!existing) {
      return NextResponse.json({ error: "طلب الصيانة غير موجود" }, { status: 404 });
    }
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "طلب الخدمة هذا يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // Engineers can only progress their own assigned requests through visit statuses.
    if (actorRole === "ENGINEER") {
      const engineer = await ownEngineerId(actor.id);
      if (existing.engineerId !== engineer) {
        return NextResponse.json({ error: "لا تملك صلاحية تنفيذ هذه العملية. راجع الأدوار والصلاحيات أو تواصل مع المدير العام.", code: "FORBIDDEN" }, { status: 403 });
      }
      const allowedStatuses = ["VISITED", "RESOLVED", "NOT_RESOLVED"];
      if ((body.engineerId && body.engineerId !== existing.engineerId) || body.priority || body.customerId) {
        return NextResponse.json({ error: "لا يمكنك تعديل هذه البيانات" }, { status: 403 });
      }
      if (body.status && !allowedStatuses.includes(body.status)) {
        return NextResponse.json({ error: "حالة غير مسموحة" }, { status: 403 });
      }
    }

    if (body.status && !VALID_STATUSES.includes(body.status)) {
      return NextResponse.json({ error: "قيمة الحالة غير صالحة" }, { status: 400 });
    }
    if ("engineerId" in body && body.engineerId) {
      const engineer = await prisma.engineer.findUnique({ where: { id: body.engineerId }, select: { id: true } });
      if (!engineer) {
        return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
      }
    }

    // A request cannot be marked resolved before an engineer owns it.
    if (body.status === "RESOLVED" && !(("engineerId" in body ? body.engineerId : existing.engineerId))) {
      return NextResponse.json(
        { error: "لا يمكن تحويل الطلب إلى «تم الحل» قبل إسناده لمهندس", code: "RESOLVE_REQUIRES_ENGINEER" },
        { status: 400 }
      );
    }

    // Resolving needs a note describing what was done, so the request keeps a trace.
    const resolutionNote = typeof body.resolutionNote === "string" ? body.resolutionNote.trim() : "";
    if (body.status === "RESOLVED" && !resolutionNote) {
      return NextResponse.json(
        { error: "اكتب ملاحظة الحل (ما الذي تم) قبل تحويل الطلب إلى «تم الحل»", code: "RESOLUTION_NOTE_REQUIRED" },
        { status: 400 }
      );
    }

    const data: Record<string, unknown> = {};
    if (body.status === "RESOLVED") {
      data.resolutionNote = resolutionNote;
    } else if (existing.status === "RESOLVED" && "status" in body && body.status !== "RESOLVED") {
      data.resolutionNote = null;
    }
    // The customer's rating of the finished visit. It used to exist only as a
    // column the screen printed and the satisfaction report summed: nothing in
    // the app ever wrote it, so the report could never leave zero. Only a
    // finished request can be rated — rating an open one would score work that
    // has not happened — and the engineer who did the work does not rate it.
    if ("customerRating" in body || "ratingNotes" in body) {
      const finishedStatus = (body.status as string | undefined) ?? existing.status;
      if (finishedStatus !== "RESOLVED" && finishedStatus !== "CLOSED") {
        return NextResponse.json(
          { error: "التقييم بعد إنهاء الطلب فقط — أنهِ الطلب أولًا ثم قيّمه.", code: "RATING_REQUIRES_FINISHED_REQUEST" },
          { status: 409 },
        );
      }
      if (actorRole === "ENGINEER") {
        return NextResponse.json(
          { error: "تقييم العميل يسجّله موظف الخدمة أو المدير، مش المهندس اللي عمل الشغل.", code: "ENGINEER_CANNOT_RATE" },
          { status: 403 },
        );
      }
      if ("customerRating" in body) {
        const raw = body.customerRating;
        if (raw === null || raw === "") {
          data.customerRating = null;
        } else {
          const rating = Number(raw);
          if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
            return NextResponse.json(
              { error: "التقييم من ١ إلى ٥ نجوم.", code: "INVALID_RATING", fieldErrors: { customerRating: "من ١ إلى ٥" } },
              { status: 400 },
            );
          }
          data.customerRating = rating;
        }
      }
      if ("ratingNotes" in body) {
        const note = typeof body.ratingNotes === "string" ? body.ratingNotes.trim() : "";
        if (note.length > 500) {
          return NextResponse.json(
            { error: "ملاحظة التقييم طويلة — ٥٠٠ حرف كحد أقصى.", code: "RATING_NOTE_TOO_LONG" },
            { status: 400 },
          );
        }
        data.ratingNotes = note || null;
      }
    }
    if ("status" in body) data.status = body.status;
    if ("engineerId" in body) data.engineerId = body.engineerId || null;
    if ("description" in body) data.description = body.description;
    if ("priority" in body && actorRole !== "ENGINEER") data.priority = body.priority;

    // Auto-status: assigning an engineer to a NEW request moves it to ASSIGNED.
    if (data.engineerId && !data.status && existing.status === "NEW") {
      data.status = "ASSIGNED";
    }
    if (data.engineerId && existing.engineerId && data.engineerId !== existing.engineerId && data.status === "ASSIGNED") {
      // keep ASSIGNED; UI reports reassignment via notification
    }

    const draft = {
      id,
      data,
      previousStatus: String(existing.status),
      previousEngineerId: existing.engineerId ?? null,
      machineId: existing.machineId ?? null,
    };

    // The window before the save: the same function inside a transaction it
    // throws away, so the status, the engineer and the machine it shows are the
    // save's own answers.
    if ((body as { action?: unknown })?.action === "preview") {
      try {
        return NextResponse.json(
          await previewUpdateServiceRequest({
            ...draft,
            requestNumber: existing.requestNumber,
            previous: {
              status: String(existing.status),
              engineerName:
                (
                  await prisma.engineer.findUnique({
                    where: { id: existing.engineerId ?? "" },
                    select: { name: true },
                  })
                )?.name ?? null,
              priority: String(existing.priority),
              description: existing.description,
              customerRating: existing.customerRating ?? null,
            },
          }),
        );
      } catch (error) {
        console.error("[service-requests/[id]] preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة التعديل. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    const updated = await updateServiceRequest(draft);
    const serviceRequest = {
      ...updated,
      engineerId: (data.engineerId as string | undefined) ?? existing.engineerId ?? null,
      machineId: existing.machineId ?? null,
    };

    // Business events
    if (data.engineerId && data.engineerId !== existing.engineerId) {
      void notifyServiceRequestAssigned({
        requestId: updated.id,
        requestNumber: updated.requestNumber,
        engineerId: data.engineerId as string,
        engineerName: updated.engineerName ?? null,
        reassigned: Boolean(existing.engineerId),
        actorId: actor.id,
      }).catch(() => undefined);
    }
    if (data.status && data.status !== existing.status) {
      void notifyServiceRequestStatusChanged({
        requestId: updated.id,
        requestNumber: updated.requestNumber,
        status: data.status as string,
        actorId: actor.id,
      }).catch(() => undefined);
    }

    // Named fields, never the row itself: a spread is how secret columns leak.
    return NextResponse.json({
      id: updated.id,
      requestNumber: updated.requestNumber,
      status: updated.status,
      priority: updated.priority,
      engineerId: (data.engineerId as string | undefined) ?? existing.engineerId ?? null,
      machineId: existing.machineId ?? null,
      customerRating: updated.customerRating,
      resolutionNote: updated.resolutionNote,
      engineer: updated.engineerName ? { name: updated.engineerName } : null,
      machineReturned: updated.machineReturned,
    });
  } catch (error) {
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[service-requests:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const admin = await requireAuth();
    if (!admin) return NextResponse.json({ error: "انتهت جلستك أو لم تسجل الدخول. سجل الدخول ثم أعد المحاولة.", code: "UNAUTHORIZED" }, { status: 401 });
    const role = (admin as { role?: string }).role;
    // Same rule the page uses to show the delete button (full-access roles);
    // the old stricter list made the button fail with a generic error.
    if (!isFullAccessRole(role)) {
      return NextResponse.json(
        { error: "ليس لديك صلاحية حذف طلب خدمة", code: "FORBIDDEN" },
        { status: 403 }
      );
    }
    const { id } = await params;
    const existing = await prisma.serviceRequest.findUnique({
      where: { id },
      select: { id: true, companyId: true, machineId: true },
    });
    if (!existing) {
      return NextResponse.json({ error: "طلب الصيانة غير موجود", code: "NOT_FOUND" }, { status: 404 });
    }
    if (!canViewCompanyReport(admin, existing.companyId)) {
      return NextResponse.json({ error: "طلب الخدمة هذا يخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }
    const body = await request.json().catch(() => ({} as { reason?: string }));
    const reason = String((body as { reason?: string })?.reason ?? "").trim();
    if (reason.length < 3) {
      return NextResponse.json(
        {
          error: "اكتب سبب حذف طلب الخدمة الأول (٣ حروف على الأقل) — السبب بيتحفظ في سجل التغييرات.",
          code: "REASON_REQUIRED",
          fieldErrors: { reason: "السبب مطلوب" },
        },
        { status: 400 },
      );
    }

    // A request with a recorded visit is not "nothing happened": the visit is
    // the engineer's own account of the work, and the engineer-performance report
    // is built from those rows. Deleting it would erase a record the system
    // already keeps, so the delete refuses and names the way out — close it.
    const visitsBefore = await prisma.visit.count({ where: { serviceRequestId: id } });
    if (visitsBefore > 0) {
      return NextResponse.json(
        {
          error: "الطلب ده عليه زيارات مسجلة — مينفعش يتمسح. اقفله بدل ما تمسحه، عشان شغل المهندس يفضل في السجلات.",
          code: "HAS_VISITS",
          visits: visitsBefore,
        },
        { status: 409 },
      );
    }

    const machineId = existing.machineId ?? null;
    let machineReturned = false;
    await auditTransaction(async (tx) => {
      await tx.problemDetail.deleteMany({ where: { serviceRequestId: id } });
      claimAudit("ServiceRequest");
      await tx.serviceRequest.delete({ where: { id } });
      // The machine was taken out of the warehouse by this request; with the
      // request gone and nothing else open on it, it goes back.
      if (machineId) {
        const stillOpen = await tx.serviceRequest.count({
          where: { machineId, status: { notIn: ["CLOSED", "RESOLVED"] } },
        });
        if (stillOpen === 0) {
          const moved = await tx.machine.updateMany({
            where: { id: machineId, currentStatus: "UNDER_MAINTENANCE" },
            data: { currentStatus: "IN_WAREHOUSE" },
          });
          machineReturned = moved.count > 0;
        }
      }
      await recordAudit(tx, {
        entity: "ServiceRequest",
        entityId: id,
        action: "DELETE",
        before: existing,
        after: { reason, visitsRemoved: 0, machineReturned },
      });
    });
    return NextResponse.json({ message: "تم حذف طلب الصيانة", machineReturned });
  } catch (error) {
    traceError("service-requests.delete", error);
    return NextResponse.json({ error: "تعذر حذف طلب الخدمة بسبب خطأ في الخادم", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
