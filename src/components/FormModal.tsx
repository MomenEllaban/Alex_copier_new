"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/i18n/context";

/** How long after opening a backdrop press is treated as the same double click. */
const BACKDROP_GRACE_MS = 400;
import { useConfirm } from "@/components/UIProvider";
import { X } from "lucide-react";

interface FormModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * Whether a press on the backdrop may close the dialog. A dialog that is
   * showing what a save is about to do turns this off while the save runs.
   */
  closeOnBackdrop?: boolean;
  title: string;
  children: React.ReactNode;
  wide?: boolean;
  /** Widest layout for data-heavy tables (e.g. tests history). */
  xl?: boolean;
  maxWidthClass?: string;
  /**
   * Which layer this dialog sits on. "above" is for the window that shows what a
   * save is about to do: it is opened from inside another dialog, and the two
   * used to be siblings at the same z-index, so the form painted over the window
   * and a person could not see or press it. An "above" dialog is rendered at the
   * end of the body with a higher layer, so no form can ever cover it.
   */
  layer?: "base" | "above";
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Everything a person could have typed into this dialog, as one string.
 *
 * Only the fields that hold typed data count: a checkbox or a button is not
 * something you lose, and a hidden field is not something you wrote. The snapshot
 * is taken when the dialog opens, so a form that arrives prefilled for an edit
 * does not warn until something is actually changed.
 */
function typedValues(root: HTMLElement | null): string {
  if (!root) return "";
  const fields = Array.from(
    root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select"),
  );
  return fields
    .filter((field) => {
      const type = (field as HTMLInputElement).type ?? "";
      if (field.tagName === "SELECT" || field.tagName === "TEXTAREA") return true;
      return !["hidden", "checkbox", "radio", "button", "submit", "reset", "file"].includes(type);
    })
    .map((field, index) => `${index}:${field.name || field.id || ""}=${String(field.value ?? "").trim()}`)
    .join("|");
}

export default function FormModal({
  open,
  onClose,
  title,
  children,
  wide,
  xl,
  maxWidthClass,
  closeOnBackdrop = true,
  layer = "base",
}: FormModalProps) {
  const { t } = useI18n();
  // A dialog on the "above" layer can only be portalled once we are in the
  // browser: the server has no body to append to.
  const [portalled, setPortalled] = useState(false);
  useEffect(() => {
    if (layer === "above") setPortalled(true);
  }, [layer]);
  const confirmAction = useConfirm();
  // What the dialog held the moment it opened. A backdrop click, the close
  // button and Escape all closed the form outright and threw away whatever was
  // typed — a whole invoice line, a contract, an employee — with no warning.
  const openedWith = useRef<string | null>(null);

  /**
   * Closing is only free when nothing was written. With data in the form the
   * person is asked first, and stays where they are unless they say yes.
   */
  const guardedClose = async () => {
    const current = typedValues(dialogRef.current);
    const untouched = openedWith.current === null || current === openedWith.current;
    if (untouched) {
      onClose();
      return;
    }
    const discard = await confirmAction({
      title: t("ui.closeWithoutSavingTitle"),
      message: t("ui.closeWithoutSavingMessage"),
    });
    if (discard) onClose();
  };
  /**
   * The second press of a double click lands on the backdrop of the dialog the
   * first press just opened. That is someone asking «did it save?», not asking
   * to close the thing they just asked for, so a backdrop press is ignored for a
   * moment after the dialog opens.
   */
  const openedAt = useRef(0);
  const backdropClose = () => {
    if (!closeOnBackdrop) return;
    if (Date.now() - openedAt.current < BACKDROP_GRACE_MS) return;
    void guardedClose();
  };
  const guardedCloseRef = useRef(guardedClose);
  useEffect(() => {
    guardedCloseRef.current = guardedClose;
  });
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // The close handler is a new function identity on most screens, so the focus
  // trap must not depend on it: an effect keyed on onClose re-ran on every
  // keystroke (each render), and its first-focus step pulled the caret out of the
  // field onto the close button after every character. The handler lives in a ref
  // and the trap is keyed on `open` alone.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    openedAt.current = Date.now();
    const frame = requestAnimationFrame(() => {
      const container = dialogRef.current;
      if (!container) return;
      openedWith.current = typedValues(container);
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (el) => el.offsetParent !== null || el.getClientRects().length > 0,
      );
      // Opening a form should put the caret in its first field, not on the close
      // button; the close button is only the fallback.
      const firstField = focusables.find((el) =>
        ["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName),
      );
      (firstField ?? focusables[0] ?? container).focus();
    });

    const onKey = (event: KeyboardEvent) => {
      const container = dialogRef.current;
      if (!container) return;
      // Only handle keys if this is the topmost open dialog in the DOM.
      const allDialogs = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
      if (allDialogs.length > 0 && allDialogs[allDialogs.length - 1] !== container.parentElement) {
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        void guardedCloseRef.current();
        return;
      }

      if (event.key === "Tab") {
        const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el.getClientRects().length > 0,
        );
        if (focusables.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
          if (document.activeElement === first || !container.contains(document.activeElement)) {
            event.preventDefault();
            last.focus();
          }
        } else if (document.activeElement === last || !container.contains(document.activeElement)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
    // Keyed on `open` only: the handler reads the latest onClose through the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const sizeClass = maxWidthClass
    ? maxWidthClass
    : xl
    ? "max-w-[96vw] xl:max-w-7xl"
    : wide
    ? "max-w-4xl"
    : "max-w-xl";

  const above = layer === "above";
  if (above && !portalled) return null;

  const body = (
    <div
      className={`fixed inset-0 ${above ? "z-[82]" : "z-50"} flex items-end justify-center bg-black/50 backdrop-blur-xs p-2 sm:items-center sm:p-4`}
      onClick={backdropClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`w-full ${sizeClass} rounded-t-2xl sm:rounded-2xl bg-white p-5 sm:p-6 shadow-2xl max-h-[92vh] overflow-y-auto overflow-x-hidden sidebar-scroll transition-all focus:outline-none`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-5 flex items-center justify-between border-b border-slate-100 pb-4">
          <h2 id={titleId} className="text-lg font-semibold text-slate-900">{title}</h2>
          <button
            type="button"
            onClick={() => { void guardedClose(); }}
            aria-label={t("ui.close")}
            title={t("ui.close")}
            className="rounded-lg p-1.5 text-gray-400 transition hover:bg-gray-100 hover:text-gray-600"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );

  // Above every form: appended to the body, on its own higher layer.
  return above ? createPortal(body, document.body) : body;
}
