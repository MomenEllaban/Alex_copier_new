// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { I18nProvider } from "@/i18n/context";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * The preview window is the only place a person sees what a save will change
 * before it changes it. These tests read it the way they will: the party, the
 * amounts, one line per record that moves with its before/after, the journal
 * entry and the warnings — and a confirm that stays shut when the server could
 * not work the effect out.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The card sits above the form in a portal on document.body, so it is not a
// child of the test's container: reading the container found an empty string and
// called a working window broken. Read the body the portal lands in.

// The house style: Arabic words, Latin digits.
const money = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const preview: ImpactPreview = {
  kind: "سند صرف نقدية",
  reference: "PAY-2026-0021",
  party: { label: "المورد", name: "شركة النور" },
  amounts: [
    { label: "الإجمالي", value: 5000, emphasis: true },
    { label: "المدفوع", value: 5000 },
    { label: "المتبقي", value: 0 },
  ],
  effects: [
    { label: "خزنة الشركة", before: 12000, after: 7000 },
    { label: "رصيد المورد", before: 9000, after: 4000 },
  ],
  journal: {
    label: "قيد يومية جديد",
    total: 5000,
    lines: [
      { account: "الموردون", debit: 5000, credit: 0 },
      { account: "الخزينة", debit: 0, credit: 5000 },
    ],
  },
  warnings: ["رصيد الخزينة بعد العملية 7000 ج.م — مش هتبقى سالبة."],
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

function render(props: Partial<Parameters<typeof ImpactPreviewDialog>[0]>) {
  const element: ReactElement = createElement(
    I18nProvider,
    null,
    createElement(ImpactPreviewDialog, {
      open: true,
      preview,
      onCancel: () => {},
      onConfirm: () => {},
      ...props,
    }),
  );
  return act(async () => {
    root.render(element);
  });
}

function button(label: string) {
  // The card is portalled onto document.body, so its buttons are not inside the
  // test container: asking the container for «تأكيد الحفظ» found nothing and the
  // click silently did nothing.
  return Array.from(document.body.querySelectorAll("button")).find((element) =>
    (element.textContent ?? "").includes(label),
  ) as HTMLButtonElement | undefined;
}

describe("ImpactPreviewDialog", () => {
  it("shows the document, the party, the amounts and every record that moves", async () => {
    await render({});
    const shown = document.body.textContent ?? "";
    expect(shown).toContain("سند صرف نقدية");
    expect(shown).toContain("PAY-2026-0021");
    expect(shown).toContain("شركة النور");
    expect(shown).toContain(money.format(5000));
    // One line per record, with the value before and after it.
    expect(shown).toContain("خزنة الشركة");
    expect(shown).toContain(money.format(12000));
    expect(shown).toContain(money.format(7000));
    expect(shown).toContain("رصيد المورد");
    // The journal entry the save will post.
    expect(shown).toContain("قيد يومية جديد");
    expect(shown).toContain("الموردون");
    // The warning about a balance that would go negative.
    expect(shown).toContain("خد بالك");
  });

  it("calls a number the sequence will hand out «الرقم المتوقع», not the document's number", async () => {
    await render({ preview: { ...preview, reference: "PO-2026-000058", referenceIsAllocated: true } });
    const shown = document.body.textContent ?? "";
    expect(shown).toContain("الرقم المتوقع");
    expect(shown).toContain("PO-2026-000058");
    // One line saying the figure is fixed at save and can move if someone saves first.
    expect(shown).toContain("بيتثبت وقت الحفظ");
  });

  it("leaves a number the person typed as it is", async () => {
    await render({ preview: { ...preview, reference: "INV-8891", referenceIsAllocated: false } });
    const shown = document.body.textContent ?? "";
    expect(shown).toContain("INV-8891");
    expect(shown).not.toContain("الرقم المتوقع");
  });

  it("confirms and goes back to the form", async () => {
    const calls: string[] = [];
    await render({ onConfirm: () => calls.push("confirm"), onCancel: () => calls.push("cancel") });
    await act(async () => {
      button("تأكيد الحفظ")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button("رجوع للتعديل")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(calls).toEqual(["confirm", "cancel"]);
  });

  it("keeps the save shut when the server could not work the effect out", async () => {
    const calls: string[] = [];
    await render({ preview: null, error: "تعذر حساب الأثر", onConfirm: () => calls.push("confirm") });
    expect(document.body.textContent ?? "").toContain("تعذر حساب الأثر");
    expect(button("تأكيد الحفظ")?.disabled).toBe(true);
    await act(async () => {
      button("تأكيد الحفظ")?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(calls).toEqual([]);
  });

  it("says it is still working instead of showing a half-filled window", async () => {
    await render({ preview: null, loading: true });
    expect(document.body.textContent ?? "").toContain("بنحسب أثر العملية");
    expect(button("تأكيد الحفظ")?.disabled).toBe(true);
  });

  it("prints a count as a count, not as money", async () => {
    await render({
      preview: {
        ...preview,
        amounts: [
          { label: "إجمالي المرتجع", value: 300, emphasis: true },
          { label: "عدد الأسطر", value: 1, format: "count" },
        ],
      },
    });
    const shown = document.body.textContent ?? "";
    // «عدد الأسطر 1.00 ج.م» read as a price for a line.
    expect(shown).toContain("عدد الأسطر");
    expect(shown).toContain("1");
    expect(shown).not.toContain("1.00");
  });

  it("prints Latin digits, never Arabic-Indic ones", async () => {
    await render({});
    const shown = document.body.textContent ?? "";
    // ١٢٣ is a defect here: the reader's bank statements and keyboard use 123.
    expect(/[\u0660-\u0669\u06F0-\u06F9]/.test(shown)).toBe(false);
    expect(shown).toContain(money.format(5000));
  });
});
