import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * نافذة «اللي هيحصل بالظبط» لازم تبان فوق الفورم اللي فتحتها.
 *
 * The window opens from inside a create/edit form. Both used to be dialogs at
 * z-50, siblings in the same stacking context, and the form was rendered later,
 * so it painted over the window: the accountant pressed save, the save waited
 * for a confirmation they could not see, and the screen looked broken. Found on
 * the live preview with the investor form.
 *
 * The fix is not a bigger number on the same layer: the window is portalled to
 * the end of the body and given its own layer above every form dialog (z-82:
 * above the z-70 form modals, below the app's confirm and toast layers, so a
 * question asked from inside the window still lands on top of it).
 */
const formModal = readFileSync("src/components/FormModal.tsx", "utf8");
const preview = readFileSync("src/components/ImpactPreviewDialog.tsx", "utf8");

describe("the impact window", () => {
  it("is portalled to the end of the body, not left beside the form", () => {
    expect(formModal).toContain('import { createPortal } from "react-dom"');
    expect(formModal).toContain("createPortal(body, document.body)");
  });

  it("sits on a layer above every form dialog", () => {
    expect(formModal).toContain('layer?: "base" | "above"');
    expect(formModal).toContain('${above ? "z-[82]" : "z-50"}');
    // The form modals it must clear.
    expect(readFileSync("src/components/ProductFormModal.tsx", "utf8")).toContain("z-[70]");
    // And the confirm/toast layers it must stay under.
    expect(readFileSync("src/components/UIProvider.tsx", "utf8")).toContain("z-[90]");
  });

  it("is opened on that layer from the shared window itself, so every screen gets it", () => {
    expect(preview).toContain('layer="above"');
    // Every screen renders this one component, so none of them can reintroduce
    // the sibling race by rendering it in its own order.
    expect(preview).toContain("<FormModal");
  });

  it("does not open on the above layer before the browser has a body to append to", () => {
    expect(formModal).toContain("if (above && !portalled) return null;");
  });
});
