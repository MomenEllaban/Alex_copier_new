// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { printHtmlDocument } from "@/lib/print-document";

/**
 * A printed sheet must open at an address, not a blob:. A blob has no page a
 * person can reopen, bookmark or send; the document is left in sessionStorage
 * and /print/view/<key> serves it as an ordinary tab.
 */
describe("printHtmlDocument opens a real page", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it("stores the sheet and opens /print/view/<key>", async () => {
    const open = vi.fn(() => ({}) as Window);
    vi.stubGlobal("open", open);
    await printHtmlDocument("<html><body><p>ورقة</p></body></html>", "قيد");
    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0]?.[0] ?? "");
    expect(url.startsWith("/print/view/")).toBe(true);
    const key = url.replace("/print/view/", "");
    expect(window.sessionStorage.getItem(key)).toContain("ورقة");
    vi.unstubAllGlobals();
  });
});

/**
 * الطباعة بتفتح تاب جديد.
 *
 * The report page rendered in the same tab, so printing cost the reader the list
 * behind it: filters, page and scroll position all gone. The sheet now opens in a
 * new tab, and the list is still there when the tab is closed.
 */
describe("printHtmlPage opens the sheet in a new tab", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    window.localStorage.clear();
  });

  it("clicks a link with target=_blank at the print page and stays on the screen", async () => {
    const clicked: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
    const before = window.location.href;
    const { printHtmlPage } = await import("@/lib/print-document");
    await printHtmlPage("<html><body><p>ورقة التقرير</p></body></html>", "أرصدة");

    expect(clicked).toHaveLength(1);
    const link = clicked[0];
    expect(link.target).toBe("_blank");
    expect(link.getAttribute("href")?.startsWith("/print/view/")).toBe(true);
    // The list did not move: the tab is new, the screen behind it is untouched.
    expect(window.location.href).toBe(before);

    const key = String(link.getAttribute("href")).replace("/print/view/", "");
    // The sheet is in both stores: a new tab may or may not inherit the opener's
    // session storage, and the print page reads whichever it finds.
    expect(window.sessionStorage.getItem(key)).toContain("ورقة التقرير");
    expect(window.localStorage.getItem(key)).toContain("ورقة التقرير");
  });
});
