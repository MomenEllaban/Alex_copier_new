import { withApiErrors, authFailure } from "@/lib/api-errors";
﻿import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { auditTransaction } from "@/lib/audit";
import { requireAuth, requirePageAccess, requireAction, type ActionKey } from "@/lib/auth-helpers";
import { notifySettlementPendingVerification } from "@/lib/notifications";
import { nextDocumentNumber } from "@/lib/document-number";
import {
  deleteCopierTestImage,
  uploadCopierTestImage,
  validateCopierTestImage,
} from "@/lib/copier-test-upload";
import { ownEngineerId } from "@/lib/engineer-scope";
import { parseEgyptDateTimeLocal } from "@/lib/datetime";
import { syncMachineMeterFromTest } from "@/lib/copier-test-meter";
import { crossCompanyResponse } from "@/lib/company-guard";
import type { CompanyScopedActor } from "@/lib/company-scope";
import { createCopierTest } from "@/lib/copier-tests/create-copier-test";
import { previewCreateCopierTest } from "@/lib/copier-tests/preview-create-copier-test";

const TEST_INCLUDE = {
  engineer: { select: { id: true, name: true } },
  machine: { select: { id: true, serialNumber: true, model: true } },
} as const;

/** Recording a test is allowed from any of the three pages that offer it. */
async function guardWrite(action: ActionKey) {
  const customersAccess = await requireAction("customers", action);
  if (customersAccess) return { actor: customersAccess };
  // Engineers (serviceRequests page) may record tests for visited customers.
  const serviceAccess = await requireAction("serviceRequests", action);
  if (serviceAccess) return { actor: serviceAccess };
  // The tests page itself (workshop staff recording the visit readings).
  const testsAccess = await requireAction("copierTests", action);
  if (testsAccess) return { actor: testsAccess };
  const authed = await requireAuth();
  return {
    actor: null,
    response: authFailure(authed),
  };
}

function actorRole(actor: unknown): string {
  return (actor as { role?: string } | null)?.role ?? "";
}

function actorId(actor: unknown): string {
  return (actor as { id?: string } | null)?.id ?? "";
}

/**
 * Engineers are scoped to their own customers: the customer must be linked
 * to the engineer's record (Customer.engineerId). Managers pass through.
 */
async function engineerScopeCheck(actor: unknown, customerId: string) {
  if (actorRole(actor) !== "ENGINEER") {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { companyId: true },
    });
    return crossCompanyResponse(actor as CompanyScopedActor, customer?.companyId ?? null);
  }
  const mine = await ownEngineerId(actorId(actor));
  if (!mine) {
    return NextResponse.json({ error: "حساب المهندس غير مرتبط", code: "ENGINEER_NOT_LINKED" }, { status: 403 });
  }
  const customer = await prisma.customer.findUnique({
    where: { id: customerId },
    select: { engineerId: true, companyId: true },
  });
  if (!customer || customer.engineerId !== mine) {
    return NextResponse.json({ error: "هذا العميل غير مسند إليك", code: "CUSTOMER_NOT_ASSIGNED" }, { status: 403 });
  }
  return crossCompanyResponse(actor as CompanyScopedActor, customer.companyId);
}

async function GET__raw(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requirePageAccess("copierTests");
    if (!user) {
      const authed = await requireAuth();
      return authFailure(authed);
    }
    const { id: customerId } = await params;

    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true },
    });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود" }, { status: 404 });
    }
    const scoped = await engineerScopeCheck(user, customerId);
    if (scoped) return scoped;

    const tests = await prisma.copierTest.findMany({
      where: { customerId },
      include: TEST_INCLUDE,
      orderBy: [{ testDate: "desc" }, { createdAt: "desc" }],
    });
    return NextResponse.json(tests);
  } catch {
    return NextResponse.json({ error: "تعذر تحميل البيانات. أعد المحاولة.", code: "FETCH_FAILED" }, { status: 500 });
  }
}

function parseOptionalInt(raw: FormDataEntryValue | null): number | null | undefined {
  if (raw == null || String(raw).trim() === "") return null;
  const n = Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 0) return undefined;
  return n;
}

async function POST__raw(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { actor, response } = await guardWrite("add");
    if (!actor && response) return response;
    const { id: customerId } = await params;

    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, name: true },
    });
    if (!customer) {
      return NextResponse.json({ error: "العميل غير موجود" }, { status: 404 });
    }
    const scoped = await engineerScopeCheck(actor, customerId);
    if (scoped) return scoped;

    const formData = await request.formData();
    const engineerId = String(formData.get("engineerId") ?? "").trim();
    const pageCountRaw = formData.get("pageCount");
    const notesRaw = formData.get("notes");
    const testDateRaw = formData.get("testDate");
    const machineIdRaw = formData.get("machineId");
    const image = formData.get("image");
    const repairStatementRaw = formData.get("repairStatement");
    const sparePartsRaw = formData.get("spareParts");
    const collectedAmountRaw = formData.get("collectedAmount");
    const collectionNoteRaw = formData.get("collectionNote");

    if (!engineerId) {
      return NextResponse.json({ error: "اختيار المهندس مطلوب", code: "ENGINEER_REQUIRED" }, { status: 400 });
    }
    const engineer = await prisma.engineer.findUnique({ where: { id: engineerId } });
    if (!engineer || !engineer.isActive) {
      return NextResponse.json({ error: "المهندس غير موجود", code: "ENGINEER_NOT_FOUND" }, { status: 400 });
    }

    const pageCount = Number(pageCountRaw);
    if (!Number.isInteger(pageCount) || pageCount < 0) {
      return NextResponse.json({ error: "عدد الأوراق يجب أن يكون رقمًا صحيحًا", code: "PAGE_COUNT_INVALID" }, { status: 400 });
    }

    const blackCounter = parseOptionalInt(formData.get("blackCounter"));
    const colorCounter = parseOptionalInt(formData.get("colorCounter"));
    if (blackCounter === undefined || colorCounter === undefined) {
      return NextResponse.json({ error: "عداد الأسود والألوان يجب أن يكونا رقمين صحيحين", code: "COUNTER_INVALID" }, { status: 400 });
    }

    let collectedAmount: number | null = null;
    if (collectedAmountRaw != null && String(collectedAmountRaw).trim() !== "") {
      collectedAmount = Number(String(collectedAmountRaw).trim());
      if (!Number.isFinite(collectedAmount) || collectedAmount <= 0) {
        return NextResponse.json({ error: "المبلغ المحصل يجب أن يكون رقمًا أكبر من صفر", code: "AMOUNT_INVALID" }, { status: 400 });
      }
    }

    const textOrNull = (v: FormDataEntryValue | null) => {
      const s = v != null ? String(v).trim() : "";
      return s === "" ? null : s;
    };
    const repairStatement = textOrNull(repairStatementRaw);
    const spareParts = textOrNull(sparePartsRaw);
    const collectionNote = textOrNull(collectionNoteRaw);

    let testDate: Date | null = new Date();
    if (testDateRaw != null && String(testDateRaw).trim() !== "") {
      testDate = parseEgyptDateTimeLocal(String(testDateRaw));
      if (Number.isNaN(testDate.getTime())) {
        return NextResponse.json({ error: "تاريخ الاختبار غير صالح", code: "TEST_DATE_INVALID" }, { status: 400 });
      }
    }

    let machineId: string | undefined;
    if (machineIdRaw != null && String(machineIdRaw).trim() !== "") {
      const machine = await prisma.machine.findUnique({ where: { id: String(machineIdRaw) } });
      if (!machine) {
        return NextResponse.json({ error: "الماكينة غير موجودة", code: "MACHINE_NOT_FOUND" }, { status: 400 });
      }
      machineId = machine.id;
    }

    const notes =
      notesRaw != null && String(notesRaw).trim() !== "" ? String(notesRaw).trim() : null;

    const draft = {
      customerId,
      customerName: customer.name,
      engineerId,
      machineId: machineId ?? null,
      pageCount,
      blackCounter: blackCounter ?? null,
      colorCounter: colorCounter ?? null,
      repairStatement,
      spareParts,
      collectedAmount,
      collectionNote,
      notes,
      testDate,
      actorId: actorId(actor),
    };

    // The window before the save: the same function inside a transaction it throws
    // away. The photo is uploaded on save, not by a preview.
    if (String(formData.get("action") ?? "") === "preview") {
      try {
        return NextResponse.json(
          await previewCreateCopierTest({
            ...draft,
            hasImage: image instanceof File && image.size > 0,
          }),
        );
      } catch (error) {
        console.error("[customers/tests] preview failed", error);
        return NextResponse.json(
          { error: "تعذر تجهيز معاينة الاختبار. لم يتغير شيء.", code: "PREVIEW_FAILED" },
          { status: 500 },
        );
      }
    }

    // Image is optional: historical/imported tests may have no photo.
    let secureUrl: string | null = null;
    let publicId: string | null = null;
    if (image instanceof File && image.size > 0) {
      const imageError = validateCopierTestImage(image);
      if (imageError) {
        return NextResponse.json({ error: imageError, code: "IMAGE_INVALID" }, { status: 400 });
      }
      const uploaded = await uploadCopierTestImage(image, customerId);
      secureUrl = uploaded.secureUrl;
      publicId = uploaded.publicId;
    }

    try {
      const created = await createCopierTest({
        ...draft,
        imageUrl: secureUrl,
        imagePublicId: publicId,
      });

      if (created.settlementId) {
        void notifySettlementPendingVerification({
          settlementId: created.settlementId,
          settlementNumber: created.settlementNumber ?? "",
          amount: created.collectedAmount ?? 0,
          collectorName: undefined,
          actorId: actorId(actor),
        }).catch(() => undefined);
      }

      return NextResponse.json(
        {
          id: created.id,
          customerId,
          engineerId,
          machineId: created.machineLabel ? machineId : null,
          pageCount: created.pageCount,
          blackCounter: created.blackCounter,
          colorCounter: created.colorCounter,
          collectedAmount: created.collectedAmount,
          settlementId: created.settlementId,
          settlementNumber: created.settlementNumber,
        },
        { status: 201 },
      );
    } catch {
      // Avoid orphan images on Cloudinary if the DB write fails.
      if (publicId) await deleteCopierTestImage(publicId);
      return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
    }
  } catch {
    return NextResponse.json({ error: "تعذرت الإضافة. لم يتم حفظ أي بيانات.", code: "CREATE_FAILED" }, { status: 500 });
  }
}

export const GET = withApiErrors(GET__raw);
export const POST = withApiErrors(POST__raw);
