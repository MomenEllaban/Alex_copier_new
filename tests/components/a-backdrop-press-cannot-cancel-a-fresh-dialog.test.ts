// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/i18n/context";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";

/**
 * ضغطة على الخلفية مش بتلغي نافذة لسه فاتحة.
 *
 * The impact window opens under the finger of whoever just pressed save twice:
 * the second press lands on its backdrop, and a backdrop press used to cancel
 * the dialog — so a person who was only asking «did it save?» cancelled their own
 * save and saw nothing happen. The same protection has to hold while a save is
 * in flight.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const preview: ImpactPreview = {
  kind: "مصروفات",
  party: null,
  amounts: [{ label: "إجمالي المصروف", value: 3, emphasis: true }],
  effects: [{ label: "خزينة الشركة القطاعي", before: -4, after: -7 }],
  journal: null,
  warnings: [],
};

let container: HTMLDivElement;
let root: Root;

const render = (props: { busy?: boolean; onCancel: () => void }) => {
  act(() => {
    root.render(
      createElement(
        I18nProvider,
        null,
        createElement(ImpactPreviewDialog, {
          open: true,
          preview,
          busy: props.busy ?? false,
          onCancel: props.onCancel,
          onConfirm: () => undefined,
        }),
      ),
    );
  });
};

// The window renders in a portal on document.body (so it can never sit under the
// form it belongs to), which means its backdrop is not inside the test container.
const backdrop = () => {
  const el = document.body.querySelector<HTMLElement>("div.fixed.inset-0");
  if (!el) throw new Error("the dialog's backdrop is not on the page");
  return el;
};

const pressBackdrop = () => {
  act(() => {
    backdrop().dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
};

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("a press on the backdrop of a dialog that just opened", () => {
  it("is treated as the second press of a double click, not as a close", async () => {
    const onCancel = vi.fn();
    render({ onCancel });

    pressBackdrop();
    expect(onCancel).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    pressBackdrop();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("cannot close the window while the save is in flight, however long it has been open", async () => {
    const onCancel = vi.fn();
    render({ busy: true, onCancel });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    pressBackdrop();
    expect(onCancel).not.toHaveBeenCalled();
  });
});
