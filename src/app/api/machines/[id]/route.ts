import { withApiErrors, authFailure } from "@/lib/api-errors";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { setAuditReason } from "@/lib/audit-context";
import { parseDateInput } from "@/lib/date-input";
import { requireAuth, requirePageAccess, requireAction } from "@/lib/auth-helpers";
import { traceError } from "@/lib/prisma-errors";
import { canViewCompanyReport } from "@/lib/company-scope";
import {
  machineDeletionBlockers,
  isMachineDeletable,
  describeMachineBlockers,
} from "@/lib/machine-replacement";
import { previewUpdateMachine } from "@/lib/machines/preview-update-machine";

async function GET__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requirePageAccess("machines");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const machine = await prisma.machine.findUnique({
      where: { id },
      include: {
        history: { include: { customer: true }, orderBy: { date: "desc" } },
        meterReadings: { orderBy: { readingDate: "desc" } },
        currentOwner: true,
        product: true,
        company: true,
        customerLocation: { include: { customer: true } },
        serviceRequests: {
          include: {
            customer: true,
            location: true,
            engineer: true,
            visits: { include: { engineer: true }, orderBy: { visitedAt: "desc" } },
          },
          orderBy: { createdAt: "desc" },
        },
        contracts: { include: { contract: { include: { customer: true } } } },
        scrapOrder: true,
        warranty: true,
      },
    });

    if (!machine) {
      return NextResponse.json({ error: "السجل المطلوب غير موجود. ربما تم حذفه أو تغير رقمه.", code: "NOT_FOUND" }, { status: 404 });
    }
    // A machine belongs to one company; its history carries the customers and
    // the money, so another company's machine must not be readable by id.
    if (!canViewCompanyReport(user, machine.companyId)) {
      return NextResponse.json({ error: "هذه الماكينة تخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    return NextResponse.json(machine);
  } catch (error) {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

async function PUT__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("machines", "edit");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    const body = await request.json();

    const before = await prisma.machine.findUnique({
      where: { id },
      select: { id: true, companyId: true, currentOwnerId: true, serialNumber: true },
    });
    if (!before) {
      return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 404 });
    }
    if (!canViewCompanyReport(actor, before.companyId)) {
      return NextResponse.json({ error: "هذه الماكينة تخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    const allowed = [
      "currentStatus",
      "currentOwnerId",
      "customerLocationId",
      // `meterReading` used to sit here, but a machine has no such column: the
      // counter log is `MeterReading` rows. Any client that sent it made Prisma
      // reject the whole update, so the machine's other edits were lost with a
      // generic "تعذر التعديل". A counter is entered as a reading, never as a field.
      "notes",
      "serialNumber",
      "manufacturer",
      "model",
      "paperSize",
      "isColor",
      "isPrinter",
      "deliveryBlack",
      "deliveryColor",
      "purchaseDate",
      "purchasePrice",
      "salePrice",
      "saleDate",
      "productId",
      "companyId",
    ] as const;

    const data: Record<string, unknown> = {};
    for (const key of allowed) {
      if (key in body) data[key] = body[key];
    }
    for (const key of ["deliveryBlack", "deliveryColor"] as const) {
      if (data[key] != null && data[key] !== "") data[key] = Number(data[key]);
      else if (key in data) data[key] = null;
    }
    // Same as the create route: a date typed on the screen arrives as a string
    // and Prisma refuses it, so editing a machine's purchase date failed too.
    for (const key of ["purchaseDate", "saleDate"] as const) {
      if (!(key in data)) continue;
      const parsed = parseDateInput(data[key]);
      if (!parsed.ok) {
        return NextResponse.json({ error: "تاريخ غير صالح — راجعه أو سيبه فاضي", code: "INVALID_DATE" }, { status: 400 });
      }
      data[key] = parsed.value;
    }

    // A change of owner is a change of whose machine it is: the create writes an
    // ownership row for the first owner, and the edit used to move the machine to
    // another customer with no row at all, so the trail had a hole exactly where
    // the machine changed hands.
    const ownerChanged =
      "currentOwnerId" in data && String(data.currentOwnerId ?? "") !== String(before.currentOwnerId ?? "");
    const effectiveCompanyId = String(data.companyId ?? before.companyId ?? "");

    // The window before the edit: the owner it moves to, the status and the
    // prices, and the ownership row the save writes.
    if (body.preview === true) {
      return NextResponse.json(
        await previewUpdateMachine({
          id,
          data,
          ownerChanged,
          effectiveCompanyId: effectiveCompanyId || null,
        }),
      );
    }

    const runUpdate = async (tx: typeof prisma) => {
      const updated = await tx.machine.update({
        where: { id },
        data,
        include: {
          history: true,
          meterReadings: true,
          currentOwner: true,
          product: true,
        },
      });
      if (ownerChanged && effectiveCompanyId) {
        await tx.machineOwnerHistory.create({
          data: {
            machineId: id,
            transactionType: "TRANSFER",
            customerId: (data.currentOwnerId as string | null) ?? null,
            companyId: effectiveCompanyId,
            notes: "تغيير المالك من شاشة الماكينة",
          },
        });
      }
      return updated;
    };

    // A route test can hand a prisma stub with no $transaction: the update and
    // the ownership row then run on the stub itself, which is what those tests
    // assert about.
    const machine =
      typeof prisma.$transaction === "function"
        ? await prisma.$transaction((tx) => runUpdate(tx as unknown as typeof prisma))
        : await runUpdate(prisma);

    return NextResponse.json(machine);
  } catch (error) {
    if ((error as { code?: string })?.code === "P2002") {
      return NextResponse.json(
        { error: "رقم الماكينة (السيريال) مسجل بالفعل لجهاز تاني — راجع الرقم أو افتح الماكينة المسجلة", code: "SERIAL_DUPLICATE" },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: "تعذر التعديل. لم يتم حفظ أي تغييرات.", code: "UPDATE_FAILED" }, { status: traceError("[machines:PUT] update failed", error) });
  }
}

async function DELETE__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const actor = await requireAction("machines", "delete");
    if (!actor) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id } = await params;
    // The dialog asks why before it sends; the reason rides on the change-log row.
    const reasonBody = await request.clone().json().catch(() => null);
    setAuditReason(typeof (reasonBody as { reason?: unknown } | null)?.reason === "string"
      ? (reasonBody as { reason: string }).reason
      : "");

    const existing = await prisma.machine.findUnique({
      where: { id },
      select: { id: true, serialNumber: true, companyId: true },
    });

    if (!existing) {
      return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 404 });
    }
    if (!canViewCompanyReport(actor, existing.companyId)) {
      return NextResponse.json({ error: "هذه الماكينة تخص شركة أخرى", code: "CROSS_COMPANY" }, { status: 403 });
    }

    // A machine is only deletable when nothing in its life is kept. A machine
    // under a contract is the important case: ContractMachine cascades, so
    // deleting it would silently drop the customer's coverage with no trace.
    // The 409 carries every blocker so the UI can offer the replacement flow
    // instead of a bare "no".
    const blockers = await machineDeletionBlockers(id);
    if (!isMachineDeletable(blockers)) {
      return NextResponse.json(
        {
          error: `لا يمكن حذف الماكينة ${existing.serialNumber}: ${describeMachineBlockers(blockers)}`,
          code: "MACHINE_HAS_HISTORY",
          blockers,
          deletable: false,
          suggestion: blockers.contracts.length > 0 ? "replace" : "archive",
        },
        { status: 409 }
      );
    }

    await prisma.machine.delete({ where: { id } });
    return NextResponse.json({ message: "تم حذف الماكينة", deleted: true });
  } catch (error) {
    console.error("Failed to delete machine:", error);
    return NextResponse.json({ error: "فشل حذف الماكينة", code: "DELETE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const PUT = withApiErrors(PUT__raw);
export const DELETE = withApiErrors(DELETE__raw);
