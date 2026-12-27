/**
 * A payroll sheet as a printable page the browser opens in its own tab.
 *
 * The session is forwarded to the API route that builds the sheet: a server-side
 * fetch is a new request with no cookies, and without this the API saw an
 * anonymous caller and the tab said the document could not be prepared.
 */
function cookieHeader(request: Request): Record<string, string> {
  const cookie = request.headers.get("cookie");
  return cookie ? { cookie } : {};
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const target = new URL(`/api/hr/payroll/${encodeURIComponent(id)}/print`, url.origin);
  target.searchParams.set("lang", lang);
  const response = await fetch(target, { cache: "no-store", headers: cookieHeader(request) });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("تعذر تجهيز مستند الطباعة.", {
      status: response.status || 502,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
  const html = await response.text();
  // ?preview=1 serves the same sheet without the print dialog, so the numbers can
  // be read on a page instead of through a modal.
  const preview = url.searchParams.get("preview") === "1";
  const script = preview ? "" : "<script>window.addEventListener('load',function(){setTimeout(function(){window.print()},150)})</script>";
  const withPrint = html.includes("</body>") ? html.replace("</body>", `${script}</body>`) : `${html}${script}`;
  return new Response(withPrint, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
