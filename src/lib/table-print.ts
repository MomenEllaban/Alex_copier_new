/**
 * The address of a printed list.
 *
 * A list screen prints by handing its own API, its own filters and the columns
 * it declares next to its table to `/print/table`, which builds the sheet on the
 * server from the same data the screen is showing. Keeping the column config
 * beside the table is what stops the paper and the screen from drifting: there
 * is one description of a row, and both of them read it.
 *
 * The filters travel as they are on the screen — not as a default — so a
 * statement printed after filtering to a month says that month on its caption.
 */

export type TablePrintColumnType = "text" | "money" | "count" | "date" | "datetime";

export interface TablePrintColumn {
  /** The header as printed. */
  label: string;
  /** A dot path into the row the API returns, e.g. "customer.name". */
  key: string;
  align?: "start" | "center" | "end";
  /** Money formats with the currency, counts without it. */
  type?: TablePrintColumnType;
  width?: string;
  nowrap?: boolean;
  /** A fixed word per stored value, e.g. { POSTED: "مرحّل" }. */
  labels?: Record<string, string>;
  /** Read these paths, in order, when the first one is empty. */
  fallback?: string | string[];
}

export interface TablePrintConfig {
  /** The API the screen already reads, by path only: "/api/expenses". */
  api: string;
  /** The query string the screen is showing. */
  query?: Record<string, string | number | boolean | null | undefined>;
  columns: TablePrintColumn[];
  title: string;
  subtitle?: string;
  landscape?: boolean;
  /** Column keys to sum into a totals row. */
  totalOf?: string[];
  totalLabel?: string;
  signatures?: boolean;
  meta?: { label: string; value: string }[];
  /** Where the refusal page sends the reader back to. */
  back?: string;
}

/** The query string of the filters, without the empty ones. */
export function tablePrintQuery(query: TablePrintConfig["query"]): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === "" || value === "ALL" || value === "all") continue;
    params.set(key, String(value));
  }
  return params.toString();
}

/** The print page for a list, ready to sit in an anchor's href. */
export function tablePrintHref(config: TablePrintConfig, lang: "ar" | "en"): string {
  const params = new URLSearchParams();
  params.set("lang", lang);
  params.set("config", JSON.stringify({
    api: config.api,
    qs: tablePrintQuery(config.query),
    title: config.title,
    subtitle: config.subtitle,
    landscape: config.landscape,
    columns: config.columns,
    totalOf: config.totalOf,
    totalLabel: config.totalLabel,
    signatures: config.signatures,
    meta: config.meta,
  }));
  if (config.back) params.set("back", config.back);
  return `/print/table?${params.toString()}`;
}
