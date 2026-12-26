// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { printHtmlPage } from "@/lib/print-document";

/**
 * طباعة كشف الرواتب لازم تفتح صفحة، مش تاب فاضي.
 *
 * The HR print button opened a blank tab. Its path called `printHtmlDocument`
 * after awaiting the sheet, and that function asks `window.open` — which a
 * browser blocks once the click's activation is spent, and a blocked popup that
 * the code then treats as opened is a tab with nothing in it.
 *
 * `printHtmlPage` is the path the reports use: the sheet is stored under a
 * one-off key and a real link with target=_blank navigates to /print/view/<key>.
 * A navigation is not a popup, so nothing is left for a blocker to swallow.
 */
describe("the payroll print goes through the print page", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  it("navigates a real link to the print page instead of asking for a popup", async () => {
    const opened = vi.spyOn(window, "open").mockImplementation(() => null);
    const clicked: string[] = [];
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement) {
      clicked.push(this.getAttribute("href") ?? "");
    };

    try {
      await printHtmlPage("<html><body><h1>كشف</h1></body></html>", "كشف رواتب");
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }

    expect(opened).not.toHaveBeenCalled();
    expect(clicked.length).toBe(1);
    expect(clicked[0]).toMatch(/^\/print\/view\/print-/);
  });

  it("leaves the sheet where the print page can find it", async () => {
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try {
      await printHtmlPage("<html><body><h1>كشف</h1></body></html>", "كشف رواتب");
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }
    const keys = Object.keys(window.sessionStorage).filter((key) => key.startsWith("print-"));
    expect(keys.length).toBe(1);
    expect(window.sessionStorage.getItem(keys[0])).toContain("كشف");
  });
});

describe("a sheet does not stay in storage", () => {
  it("drops a stale sheet the next time anything is printed", async () => {
    const oldKey = `print-${Date.now() - 60 * 60 * 1000}-stale01`;
    window.localStorage.setItem(oldKey, "<html>payroll</html>");
    window.sessionStorage.setItem(oldKey, "<html>payroll</html>");
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try {
      await printHtmlPage("<html><body>fresh</body></html>", "كشف");
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }
    expect(window.localStorage.getItem(oldKey)).toBeNull();
    expect(window.sessionStorage.getItem(oldKey)).toBeNull();
  });

  it("keeps a sheet that is still within its ten minutes", async () => {
    const recent = `print-${Date.now() - 60 * 1000}-recent1`;
    window.localStorage.setItem(recent, "<html>just printed</html>");
    const realClick = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try {
      await printHtmlPage("<html><body>fresh</body></html>", "كشف");
    } finally {
      HTMLAnchorElement.prototype.click = realClick;
    }
    expect(window.localStorage.getItem(recent)).toContain("just printed");
  });
});
