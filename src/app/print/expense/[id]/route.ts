/** An expense voucher as its own printable page (the browser opens the tab). */
/**
 * The session, forwarded to the API route that builds the sheet.
 *
 * A server-side fetch is a new request with no cookies, so the API route saw an
 * anonymous caller, refused, and the print tab said «تعذر تجهيز مستند الطباعة»
 * while the same URL with the browser's own cookies rendered fine.
 */
function cookieHeader(request: Request): Record<string, string> {
  const cookie = request.headers.get("cookie");
  return cookie ? { cookie } : {};
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const url = new URL(request.url);
  const lang = url.searchParams.get("lang") === "en" ? "en" : "ar";
  const target = new URL(`/api/expenses/${encodeURIComponent(id)}/print`, url.origin);
  target.searchParams.set("lang", lang);
  const response = await fetch(target, { cache: "no-store", headers: cookieHeader(request) });
  if (!response.ok || !response.headers.get("content-type")?.startsWith("text/html")) {
    return new Response("تعذر تجهيز مستند الطباعة.", { status: response.status || 502, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const html = await response.text();
  // ?preview=1 serves the same sheet without the print dialog: a reviewer reads
  // the HTML and the numbers without a modal covering the page.
  const preview = new URL(request.url).searchParams.get("preview") === "1";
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
