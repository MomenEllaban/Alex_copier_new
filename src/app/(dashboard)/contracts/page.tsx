"use client";

import { formatEgyptDateISO } from "@/lib/datetime";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import { arabicFieldError } from "@/lib/arabic-form-validation";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AddFormBoundary, useAutoAddForm } from "@/hooks/useAutoAddForm";
import { useI18n, type TFn } from "@/i18n/context";
import Pagination from "@/components/Pagination";
import SearchInput from "@/components/SearchInput";
import FilterSelect from "@/components/FilterSelect";
import ExportButton from "@/components/ExportButton";
import TablePrintButton from "@/components/TablePrintButton";
import StatsCards from "@/components/StatsCards";
import { BadgeCheck, Clock, Eye, FileText, Pencil, Plus, Save, Trash2, Wallet } from "lucide-react";
import { useUrlParams, useSearchWithDefault } from "@/hooks/useUrlParams";
import FormModal from "@/components/FormModal";
import SelectWithAdd from "@/components/SelectWithAdd";
import PrintMenu from "@/components/PrintMenu";
import { DateOnlyCell } from "@/components/DateOnlyCell";
import { useConfirm, useToast } from "@/components/UIProvider";
import { treasuryOptionLabel } from "@/lib/treasury-option-label";
import { apiErrorMessage } from "@/lib/api-client";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { notifyDataChanged } from "@/lib/data-events";
import { formatNumberAr, formatNumberByLocale } from "@/lib/format-number";
import RowAction from "@/components/RowAction";
import ListSkeleton, { ListErrorState, SlowRequestHint } from "@/components/ListSkeleton";
import { usePermissions } from "@/components/PermissionsProvider";
import ImportDialog from "@/components/ImportDialog";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";
import DateField from "@/components/DateField";
import { collectAllPages, shortExportNote } from "@/lib/export-pages";
import ImpactPreviewDialog, { type ImpactPreview } from "@/components/ImpactPreviewDialog";

const CONTRACT_TYPE_OPTIONS = (t: TFn) => ([
  { value: "ARCHIVE", label: t("reports.contractTypes.ARCHIVE") },
  { value: "RENTAL", label: t("reports.contractTypes.RENTAL") },
  { value: "VISIT", label: t("reports.contractTypes.VISIT") },
  { value: "WARRANTY", label: t("reports.contractTypes.WARRANTY") },
  { value: "CONTRACT_REQUIRED", label: t("reports.contractTypes.CONTRACT_REQUIRED") },
  { value: "MAINTENANCE_ONLY", label: t("reports.contractTypes.MAINTENANCE_ONLY") },
  { value: "MAINTENANCE_AND_PARTS", label: t("reports.contractTypes.MAINTENANCE_AND_PARTS") },
  { value: "MAINTENANCE_AND_PRINTING", label: t("reports.contractTypes.MAINTENANCE_AND_PRINTING") },
]);

// One label per type, and no two types share a label: four of them used to read
// «صيانه», so the list could not tell a maintenance-only contract from one that
// includes parts or printing.
const TYPE_LABELS = (t: TFn): Record<string, string> => ({
  ARCHIVE: t("reports.contractTypes.ARCHIVE"),
  RENTAL: t("reports.contractTypes.RENTAL"),
  VISIT: t("reports.contractTypes.VISIT"),
  WARRANTY: t("reports.contractTypes.WARRANTY"),
  CONTRACT_REQUIRED: t("reports.contractTypes.CONTRACT_REQUIRED"),
  MAINTENANCE_ONLY: t("reports.contractTypes.MAINTENANCE_ONLY"),
  MAINTENANCE_AND_PARTS: t("reports.contractTypes.MAINTENANCE_AND_PARTS"),
  MAINTENANCE_AND_PRINTING: t("reports.contractTypes.MAINTENANCE_AND_PRINTING"),
});

/** ACTIVE with a future start date is shown (and counted) as "not started". */
const NOT_STARTED = "NOT_STARTED";
function effectiveStatus(c: { status: string; startDate: string }): string {
  return c.status === "ACTIVE" && new Date(c.startDate).getTime() > Date.now() ? NOT_STARTED : c.status;
}

/** The quick filters a link can carry, in the words the tile uses. */
const QUICK_FILTER_LABELS = (t: TFn): Record<string, string> => ({
  active: t("ui.activeContracts"),
  expired: t("ui.expiredButStillActive"),
  expiring: t("ui.expiringWithin30Days"),
});

const STATUS_LABELS = (t: TFn): Record<string, string> => ({
  ACTIVE: t("ui.active"),
  NOT_STARTED: t("ui.notStarted"),
  EXPIRED: t("ui.expired"),
  TERMINATED: t("ui.cancelled_3"),
  SUSPENDED: t("ui.paused"),
});

const BILLING_LABELS = (t: TFn): Record<string, string> => ({
  MONTHLY: t("ui.monthly"),
  HALF_YEARLY: t("ui.halfYearly"),
  QUARTERLY: t("ui.quarterly"),
  YEARLY: t("ui.yearly"),
});

// «آجل» is the word the accountant uses, and it is the same word the purchases
// and treasury screens use for a credit document. The contracts form said «أجل»,
// so a reader looking for «آجل» could not find it on the payment control at all.
const PAYMENT_METHOD_LABELS = (t: TFn): Record<string, string> => ({
  CASH: t("ui.cash_4"),
  CREDIT: t("ui.credit"),
});

const PAYMENT_METHOD_OPTIONS = ["CASH", "CREDIT"] as const;

const contractTypeColors: Record<string, string> = {
  ARCHIVE: "bg-slate-100 text-slate-800 border border-slate-300",
  RENTAL: "bg-blue-100 text-blue-800 border border-blue-300",

  VISIT: "bg-amber-100 text-amber-800 border border-amber-300",
  WARRANTY: "bg-purple-100 text-purple-800 border border-purple-300",
  CONTRACT_REQUIRED: "bg-rose-100 text-rose-800 border border-rose-300",
  MAINTENANCE_ONLY: "bg-emerald-100 text-emerald-800 border border-emerald-300",
  MAINTENANCE_AND_PARTS: "bg-teal-100 text-teal-800 border border-teal-300",
  MAINTENANCE_AND_PRINTING: "bg-indigo-100 text-indigo-800 border border-indigo-300",
};

const statusColors: Record<string, string> = {
  ACTIVE: "bg-green-100 text-green-800",
  NOT_STARTED: "bg-sky-100 text-sky-800",
  EXPIRED: "bg-gray-100 text-gray-800",
  TERMINATED: "bg-red-100 text-red-800",
  SUSPENDED: "bg-yellow-100 text-yellow-800",
};

interface Customer { id: string; name: string; }
interface Company { id: string; name: string; nameAr?: string | null; }
interface Machine { id: string; serialNumber: string; model: string | null; currentOwnerId: string | null; }
interface ContractMachine { id: string; machineId: string; machine: { id: string; serialNumber: string; model: string | null }; }
interface ContractStats {
  total: number; active: number; expiringSoon: number; activeValue: number; totalValue: number;
}

const EMPTY_STATS: ContractStats = { total: 0, active: 0, expiringSoon: 0, activeValue: 0, totalValue: 0 };

interface Contract {
  id: string; contractNumber: string; customerId: string; companyId: string | null; company?: Company | null; contractType: string; status: string;
  startDate: string; endDate: string; value: number; amountPaid: number; paymentMethod: string; billingCycle: string;
  notes: string | null; createdAt: string; customer: Customer; machines: ContractMachine[];
  _count: { visits: number };
}

/**
 * The rent schedule a deferred («آجل») rent contract carries: one row per billing
 * cycle, with what was collected applied to the oldest cycle first.
 */
interface RentSchedule {
  rows: Array<{ sequence: number; dueDate: string; amount: number; paid: number; remaining: number }>;
  collected: number;
  scheduledTotal: number;
}

/**
 * Add months to a `yyyy-mm-dd` day without passing through a Date's local/UTC
 * conversion, which turned midnight into the previous day whenever the range
 * crossed the daylight-saving change (17/12 + 6 months gave 16/06).
 *
 * Month-end rule: when the target month is shorter, the result is its last day
 * (31 January + 1 month = 28 or 29 February). Same rule on create and edit.
 */
const addMonthsToDate = (dateInput: string, months: number): string => {
  const [year, month, day] = dateInput.split("-").map(Number);
  if (!year || !month || !day) return dateInput;
  const targetMonthIndex = month - 1 + months;
  const targetYear = year + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const lastDayOfTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${targetYear}-${pad(targetMonth + 1)}-${pad(Math.min(day, lastDayOfTarget))}`;
};

/** Today in Cairo time, as a `yyyy-mm-dd` value. */
const todayInputDate = () => formatEgyptDateISO(new Date());

type ContractExportRow = Pick<Contract, "contractNumber" | "customer" | "contractType" | "status" | "value" | "startDate" | "endDate"> & { _count: { machines: number } };

interface ContractTreasury {
  id: string;
  name: string;
  companyId: string | null;
  currentBalance: number;
  isDefault: boolean;
}

const makeBlankContractForm = () => ({
  customerId: "",
  companyId: "",
  contractType: "MAINTENANCE_ONLY",
  startDate: "",
  endDate: "",
  value: "",
  amountPaid: "",
  paymentMethod: "CASH",
  treasuryId: "",
  billingCycle: "MONTHLY",
  notes: "",
  machineIds: [] as string[],
});

export default function ContractsPage() {
  const { t, dir, locale } = useI18n();
  const confirmAction = useConfirm();
  const { success: toastSuccess, error: toastError } = useToast();
  const [contracts, setContracts] = useState<Contract[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const treasuryOwnerNames = useMemo(
    () => new Map(companies.map((c) => [c.id, c.nameAr || c.name])),
    [companies],
  );
  const [treasuries, setTreasuries] = useState<ContractTreasury[]>([]);
  // Only the chosen customer's machines: the covered-machines picker never
  // showed anything else, and the whole book was 274 KB for 2,353 rows.
  const [machines, setMachines] = useState<Machine[]>([]);
  const [contractDelete, setContractDelete] = useState<{ id: string; number: string; collected: number; machines: number } | null>(null);
  const [contractDeleteBusy, setContractDeleteBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewingContract, setViewingContract] = useState<Contract | null>(null);
  const urlParams = useUrlParams(["focus"]);
  const focusedContract = urlParams.focus ? contracts.find((c) => c.id === urlParams.focus) : undefined;
  const editingContract = editingId ? contracts.find((c) => c.id === editingId) : undefined;
  const [search, setSearchInput] = useSearchWithDefault(focusedContract?.contractNumber ?? "");
  const [statusFilter, setStatusFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [form, setForm] = useState(makeBlankContractForm);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<ContractStats>(EMPTY_STATS);
  const PAGE_SIZE = 25;
  const searchParams = useSearchParams();
  const urlFilter = searchParams.get("filter") || "";
  const router = useRouter();

  // A link from an invoice or a machine opens this form already filled in:
  // the customer, the machine and the price come from the document the person
  // was looking at, and they review the contract before it is saved. Nothing
  // here creates a contract on its own.
  const prefill = {
    customerId: searchParams.get("customerId") || "",
    machineId: searchParams.get("machineId") || "",
    companyId: searchParams.get("companyId") || "",
    value: searchParams.get("value") || "",
    type: searchParams.get("type") || "",
  };
  const prefillApplied = useRef(false);
  useEffect(() => {
    if (prefillApplied.current) return;
    if (!prefill.customerId && !prefill.machineId) return;
    prefillApplied.current = true;
    setForm((current) => ({
      ...current,
      contractType: prefill.type || "MAINTENANCE_ONLY",
      ...(prefill.companyId ? { companyId: prefill.companyId } : {}),
      ...(prefill.customerId ? { customerId: prefill.customerId } : {}),
      ...(prefill.value ? { value: prefill.value } : {}),
      // The machine picker only lists the chosen customer's machines, so the
      // machine is pre-filled together with its owner and never on its own.
      ...(prefill.machineId && prefill.customerId ? { machineIds: [prefill.machineId] } : {}),
    }));
    setShowForm(true);
  }, [prefill.customerId, prefill.machineId, prefill.companyId, prefill.value, prefill.type]);

  // Filters and paging live on the server: the page only ever holds one page of
  // contracts, so the list opens in seconds whatever the book size.
  const buildContractsUrl = (pageNumber: number, pageSize: number, forExport = false) => {
    const params = new URLSearchParams();
    params.set("page", String(pageNumber));
    params.set("pageSize", String(pageSize));
    if (forExport) params.set("export", "1");
    if (search) params.set("q", search);
    if (statusFilter) params.set("status", statusFilter);
    if (typeFilter) params.set("type", typeFilter);
    if (companyFilter) params.set("companyId", companyFilter);
    if (urlFilter) params.set("filter", urlFilter);
    return `/api/contracts?${params.toString()}`;
  };

  const remainingAmount = Number(form.value || 0) - Number(form.amountPaid || 0);
  const billingCycleMonths: Record<string, number> = {
    MONTHLY: 1,
    HALF_YEARLY: 6,
    QUARTERLY: 3,
    YEARLY: 12,
  };

  const updateEndDateFromCycle = (nextStartDate: string, nextCycle: string) => {
    if (!nextStartDate || !billingCycleMonths[nextCycle]) return;
    setForm((prev) => ({
      ...prev,
      endDate: addMonthsToDate(nextStartDate, billingCycleMonths[nextCycle]),
    }));
  };

  // The picker follows the customer: one small request instead of the table.
  useEffect(() => {
    const customerId = form.customerId;
    let cancelled = false;
    if (!showForm || !customerId) {
      // Clearing a list is not a render loop; the rule cannot tell the two
      // apart, and leaving the previous customer's machines on screen is worse.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMachines([]);
      return;
    }
    fetch(`/api/machines?fields=id,serialNumber,model&owner=${encodeURIComponent(customerId)}&limit=200`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : []))
      .then((rows) => {
        if (!cancelled) setMachines(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (!cancelled) setMachines([]);
      });
    return () => {
      cancelled = true;
    };
  }, [showForm, form.customerId]);

  /** One page of customers for the picker, searched on the server. */
  const searchCustomers = useCallback(async (query: string) => {
    // Living customers only: an archived row must never be selectable on a new
    // contract, and the customers screen hides the same rows.
    const params = new URLSearchParams({ fields: "id,name", limit: "50", archived: "0" });
    if (query.trim()) params.set("q", query.trim());
    const res = await fetch(`/api/customers?${params.toString()}`, { cache: "no-store" });
    if (!res.ok) return [];
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows)
      ? (rows as { id: string; name: string }[]).map((row) => ({ value: row.id, label: row.name }))
      : [];
  }, []);

  const fetchData = async () => {
    try {
      const [cRes, custRes, coRes, trRes] = await Promise.all([
        fetch(buildContractsUrl(page, PAGE_SIZE), { cache: "no-store" }),
        // The picker shows a name. The whole customer record is 1.7 MB for
        // 2,500 rows, and none of it was rendered here.
        fetch("/api/customers?fields=id,name&archived=0", { cache: "no-store" }),
        fetch("/api/companies", { cache: "no-store" }),
        fetch("/api/treasury?includeShared=true", { cache: "no-store" }),
      ]);
      if (!cRes.ok) {
        // A 500 still parses as JSON: check the response or a broken
        // load falls through to the empty state.
        const failure = await cRes.json().catch(() => null);
        setLoadError(apiErrorMessage(failure, t));
        return;
      }
      // Guard the shape: a failed request resolves to an error object, and
      // storing that would make the `.filter()` below throw and blank the page.
      const [contractsData, customersData, companiesData, treasuriesData] = await Promise.all([
        cRes.json(),
        custRes.json(),
        coRes.json(),
        trRes.ok ? trRes.json().catch(() => []) : Promise.resolve([]),
      ]);
      if (Array.isArray(contractsData)) {
        setContracts(contractsData);
      } else {
        const list = contractsData as { items?: Contract[]; total?: number; stats?: ContractStats } | null;
        setContracts(Array.isArray(list?.items) ? list.items : []);
        setTotal(Number(list?.total) || 0);
        setStats(list?.stats ?? EMPTY_STATS);
      }
      setCustomers(Array.isArray(customersData) ? customersData : []);
      setCompanies(Array.isArray(companiesData) ? companiesData : []);
      setTreasuries(Array.isArray(treasuriesData) ? treasuriesData : []);
      setLoadError("");
    } catch {
      // A failed load must not look like an empty list.
      setLoadError(t("common.loadFailed"));
      setContracts([]);
      setCustomers([]);
      setMachines([]);
    } finally {
      setLoading(false);
    }
  };

  const { refresh, refreshing } = useAutoRefresh(fetchData, ["contracts", "machines", "customers", "service-requests"]);

  // Mount goes through `refresh`, the same entry point the RefreshButton and
  // the event bus use, so there is only one fetch path to reason about.
  useEffect(() => {
    refresh();
  }, [refresh]);

  // A deep link (?focus=<id>) can point at a contract that is not on the first
  // page; look its number up and let the server-side search find it.
  useEffect(() => {
    if (!urlParams.focus || focusedContract) return;
    let cancelled = false;
    fetch(`/api/contracts/${urlParams.focus}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { contractNumber?: string } | null) => {
        if (!cancelled && body?.contractNumber) setSearchInput(body.contractNumber);
      })
      .catch(() => {
        /* the list still opens; only the highlight is lost */
      });
    return () => {
      cancelled = true;
    };
  }, [urlParams.focus, focusedContract, setSearchInput]);

  // A filter or page change is a new query, not a local slice.
  const firstFilterRun = useRef(true);
  useEffect(() => {
    if (firstFilterRun.current) {
      firstFilterRun.current = false;
      return;
    }
    void refresh();
  }, [search, statusFilter, typeFilter, urlFilter, companyFilter, page, refresh]);

  useAutoAddForm(() => { void refresh(); setShowForm(true); });

  /** The window before a contract is saved: its number, its rent and its receipt. */
  const [createPreview, setCreatePreview] = useState<ImpactPreview | null>(null);

  const handleCreate = async (e?: React.FormEvent, previewShown = false) => {
    if (e?.defaultPrevented) return;
    e?.preventDefault();
    // A refusal names the field it is about («اختار «الشركة»») instead of a bare
    // «مطلوب» that leaves the reader hunting the form for the empty box.
    const refusal =
      arabicFieldError({ required: true, type: "select-one", label: t("common.company"), value: form.companyId }) ??
      arabicFieldError({ required: true, type: "select-one", label: t("contracts.selectCustomer"), value: form.customerId });
    if (refusal) {
      toastError(refusal);
      return;
    }
    setSaving(true);
    try {
      // The contract number, the rent recognised on the customer and the receipt
      // are all written by the save; they are shown before the press.
      if (!previewShown) {
        const res = await fetch("/api/contracts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...form,
            value: parseFloat(form.value) || 0,
            amountPaid: parseFloat(form.amountPaid) || 0,
            action: "preview",
          }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
        setCreatePreview(data);
        return;
      }
      const res = await fetch("/api/contracts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, value: parseFloat(form.value) || 0, amountPaid: parseFloat(form.amountPaid) || 0 }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
      setCreatePreview(null);
      setShowForm(false);
      setForm(makeBlankContractForm());
      await refresh();
      notifyDataChanged(["contracts", "machines", "customers", "treasury"]);
      toastSuccess(t("common.savedSuccessfully"));
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  /** The window before an edit: the rent it re-posts and the receipt it adds. */
  const [updatePreview, setUpdatePreview] = useState<ImpactPreview | null>(null);

  const handleUpdate = async (e?: React.FormEvent, previewShown = false) => {
    if (e?.defaultPrevented) return;
    e?.preventDefault();
    if (!editingId) { setSaving(false); return; }
    setSaving(true);
    try {
    // An edit can re-post the rent and add a receipt: shown before the press.
    if (!previewShown) {
      const previewRes = await fetch(`/api/contracts/${editingId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          value: parseFloat(form.value) || 0,
          amountPaid: parseFloat(form.amountPaid) || 0,
          action: "preview",
        }),
      });
      const previewData = await previewRes.json().catch(() => null);
      if (!previewRes.ok) { toastError(apiErrorMessage(previewData, t)); return; }
      setUpdatePreview(previewData);
      return;
    }
    const res = await fetch(`/api/contracts/${editingId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...form,
        value: parseFloat(form.value) || 0,
        amountPaid: parseFloat(form.amountPaid) || 0,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
    setUpdatePreview(null);
    setEditingId(null);
    setForm(makeBlankContractForm());
    setShowForm(false);
    await refresh();
    notifyDataChanged(["contracts", "machines", "customers", "treasury"]);
    toastSuccess(t("common.savedSuccessfully"));
    } catch {
      toastError(t("common.error"));
    } finally {
      setSaving(false);
    }
  };

  // Readable by roles that may not write to it: the buttons follow the matrix.
  const { canAct } = usePermissions();
  const canAdd = canAct("contracts", "add");
  const canImport = canAct("contracts", "import");
  const [showImport, setShowImport] = useState(false);
  const canEdit = canAct("contracts", "edit");
  const canDelete = canAct("contracts", "delete");

  const handleDelete = async (id: string) => {
    const contract = contracts.find((item) => item.id === id);
    // Deleting a contract that collected money reverses its receipt in the
    // treasury and moves the customer's balance back. The cancel dialog says so;
    // the delete dialog has to say it too, or the accountant confirms a money
    // movement they were never told about.
    const collected = Number(contract?.amountPaid ?? 0);
    const message =
      collected > 0
        ? t("contracts.deleteWithCollection", {
            p1: contract?.contractNumber || id,
            p2: formatNumberByLocale(collected, locale),
          })
        : t("common.deleteConfirm");
    setContractDelete({
      id,
      number: contract?.contractNumber || id,
      collected,
      machines: contract?.machines?.length ?? 0,
    });
  };

  /** The window before a delete that reverses receipts: the money that comes back. */
  const [deletePreview, setDeletePreview] = useState<ImpactPreview | null>(null);
  const [deletePreviewReason, setDeletePreviewReason] = useState("");

  const handleContractDelete = async (reason: string, previewShown = false) => {
    const target = contractDelete;
    if (!target) return;
    // A contract with collections reverses them on delete, so it is a money
    // action: the receipts and the amount are shown before the press.
    if (!previewShown) {
      setContractDeleteBusy(true);
      const res = await fetch(`/api/contracts/${target.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, action: "preview" }),
      });
      const data = await res.json().catch(() => null);
      setContractDeleteBusy(false);
      if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
      setDeletePreviewReason(reason);
      setDeletePreview(data);
      return;
    }
    setContractDeleteBusy(true);
    const res = await fetch(`/api/contracts/${target.id}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok) { toastError(apiErrorMessage(data, t)); setContractDeleteBusy(false); return; }
    setDeletePreview(null);
    setContractDelete(null);
    setContractDeleteBusy(false);
    setViewingContract(null);
    await refresh();
    notifyDataChanged(["contracts", "machines", "customers", "treasury"]);
    toastSuccess(t("common.deletedSuccessfully"));
  };

  const openEdit = (c: Contract) => {
    setEditingId(c.id);
    setForm({
      customerId: c.customerId,
      companyId: c.companyId || "",
      contractType: c.contractType,
      startDate: c.startDate.slice(0, 10),
      endDate: c.endDate.slice(0, 10),
      value: String(c.value),
      amountPaid: String(c.amountPaid),
      paymentMethod: c.paymentMethod,
      treasuryId: "",
      billingCycle: c.billingCycle,
      notes: c.notes || "",
      machineIds: c.machines.map((m) => m.machineId),
    });
    setShowForm(true);
  };

  // The rent schedule is not on the list rows: it is read with the contract
  // itself, so the panel shows the cycles and what each still owes.
  const [rentSchedule, setRentSchedule] = useState<RentSchedule | null>(null);
  const openView = (c: Contract) => {
    setViewingContract(c);
    setRentSchedule(null);
    fetch(`/api/contracts/${c.id}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        const rows = Array.isArray(data.installments) ? data.installments : [];
        setRentSchedule({
          rows,
          collected: Number(data.collected ?? 0),
          scheduledTotal: Number(data.scheduledTotal ?? 0),
        });
      })
      .catch(() => setRentSchedule({ rows: [], collected: 0, scheduledTotal: 0 }));
  };

  const handleStatusToggle = async (id: string, currentStatus: string) => {
    const nextStatus = currentStatus === "ACTIVE" ? "TERMINATED" : "ACTIVE";
    const contract = contracts.find((item) => item.id === id);
    if (currentStatus === "ACTIVE" && !(await confirmAction({ title: t("contracts.terminate"), message: t("ui.cancelContractP1TheCollection", { p1: contract?.contractNumber || id }) }))) return;
    const res = await fetch(`/api/contracts/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: nextStatus }) });
    const data = await res.json().catch(() => null);
    if (!res.ok) { toastError(apiErrorMessage(data, t)); return; }
    await refresh();
    notifyDataChanged(["contracts", "machines", "customers", "treasury"]);
  };

  // The server already applied the filters, so what it returned is the page.
  const hasActiveFilters = statusFilter !== "" || typeFilter !== "" || companyFilter !== "" || search !== "" || urlFilter !== "";
  const filtered = contracts;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paged = contracts;

  const exportContracts = async () => {
    // The list is paged now, so the export walks the pages the filters match.
    const exportPageSize = 1_000;
    // Every page until the set is exhausted; a walk that cannot finish says so
    // in the file and on screen.
    const walk = await collectAllPages<ContractExportRow>(async (page, size) => {
      const res = await fetch(buildContractsUrl(page, size, true), { cache: "no-store" });
      if (!res.ok) throw new Error(`Contract export request failed (${res.status})`);
      const body = (await res.json()) as { items?: ContractExportRow[]; total?: number } | null;
      if (!body || !Array.isArray(body.items) || typeof body.total !== "number" || !Number.isSafeInteger(body.total) || body.total < 0) {
        throw new Error("Invalid contract export response");
      }
      return { items: body.items, total: body.total };
    }, { pageSize: exportPageSize });
    return {
      ...exportRows(walk.rows),
      ...(walk.complete ? {} : { note: shortExportNote(t, walk.rows.length) }),
    };
  };

  const exportRows = (filtered: ContractExportRow[]) => ({
    headers: [
      t("contracts.contractNumber"),
      t("serviceRequests.customer"),
      t("contracts.type"),
      t("common.status"),
      t("contracts.value"),
      t("contracts.startDate"),
      t("contracts.endDate"),
      t("contracts.machines"),
    ],
    rows: filtered.map((c) => [
      c.contractNumber,
      c.customer?.name || "",
      TYPE_LABELS(t)[c.contractType] || c.contractType,
      STATUS_LABELS(t)[effectiveStatus(c)] || c.status,
      String(c.value),
      formatEgyptDateISO(c.startDate),
      formatEgyptDateISO(c.endDate),
      String(c._count.machines),
    ]),
  });

  return (
    <div dir={dir} className="space-y-5">
      <AddFormBoundary />
      <div className={`flex flex-col gap-3 rounded-2xl border p-5 shadow-sm${" "} ${SECTION_THEME.contracts.surface} ${SECTION_THEME.contracts.border} sm:flex-row sm:items-center sm:justify-between`}>
        <div>
          <div className="flex items-center gap-3">
            <SectionIcon section="contracts" size="sm" />
          <h1 className="mt-1 text-xl font-bold text-slate-900 sm:text-2xl lg:text-3xl">{t("contracts.title")}</h1>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canImport && (
            <button
              onClick={() => setShowImport(true)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-sky-600 px-4 py-2.5 text-sm font-semibold text-sky-700 transition hover:bg-sky-50"
            >
              {t("common.import")}
            </button>
          )}
          {canAdd && (
          <button onClick={() => { void refresh(); setShowForm(true); }} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-sky-700">
            <Plus size={16} />{t("contracts.addContract")}
          </button>
          )}
        </div>
      </div>

      <StatsCards
        section="contracts"
        loading={loading}
        columns={4}
        stats={[
          { label: t("contracts.stats.total"), value: formatNumberAr(stats.total), icon: <FileText size={18} />, tone: "sky" },
          { label: t("contracts.stats.active"), value: formatNumberAr(stats.active), icon: <BadgeCheck size={18} />, tone: "green" },
          { label: t("contracts.stats.expiringSoon"), value: formatNumberAr(stats.expiringSoon), icon: <Clock size={18} />, tone: "amber" },
          { label: t("contracts.stats.totalValue"), value: t("ui.p1Egp", { p1: formatNumberAr(stats.totalValue) }), icon: <Wallet size={18} />, tone: "purple" },
        ]}
      />

    <FormModal open={showForm} onClose={() => { setShowForm(false); setEditingId(null); setForm(makeBlankContractForm()); }} title={editingId ? `${t("common.edit")} — ${editingContract?.contractNumber || editingId}` : t("contracts.addContract")} wide>
        <form noValidate onSubmit={editingId ? handleUpdate : handleCreate} className="space-y-5">
          <div>
            <label htmlFor="company" className="mb-1 block text-sm font-medium">{t("common.company")} *</label>
            <select id="company" required value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, treasuryId: "" })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm">
              <option value="">{t("common.selectOption")}</option>
              {companies.map((company) => <option key={company.id} value={company.id}>{company.nameAr || company.name}</option>)}
            </select>
          </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <SelectWithAdd
                label={t("contracts.selectCustomer")}
                value={form.customerId}
                onChange={(v) => setForm({ ...form, customerId: v })}
                options={customers.map((c) => ({ value: c.id, label: c.name }))}
                valueLabel={editingContract?.customer?.name ?? customers.find((c) => c.id === form.customerId)?.name}
                remoteSearch={searchCustomers}
                placeholder={t("contracts.selectCustomer")}
                required
              quickAddTitle={t("ui.addANewCustomer")}
              quickAddFields={[
                { key: "name", label: t("ui.customerName"), required: true },
                { key: "phone", label: t("ui.phone"), placeholder: "01xxxxxxxxx" },
                { key: "email", label: t("ui.email"), type: "email" },
                { key: "address", label: t("ui.address") },
                { key: "city", label: t("ui.city") },
                { key: "customerType", label: t("ui.customerType"), type: "select", options: [{ value: "INDIVIDUAL", label: t("ui.individual") }, { value: "COMPANY", label: t("ui.company") }] },
              ]}
                quickAddEndpoint="/api/customers"
                onQuickAddSuccess={(item) => {
                  setCustomers((prev) => [...prev, item]);
                  setForm((f) => ({ ...f, customerId: item.id }));
                }}
              />
              <div className="space-y-1.5">
                <label htmlFor="type" className="block text-sm font-medium text-slate-700">{t("contracts.type")}</label>
                <select id="type" value={form.contractType} onChange={(e) => setForm({ ...form, contractType: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="ARCHIVE">{TYPE_LABELS(t).ARCHIVE}</option>
                  <option value="RENTAL">{TYPE_LABELS(t).RENTAL}</option>
                  <option value="VISIT">{TYPE_LABELS(t).VISIT}</option>
                  <option value="WARRANTY">{TYPE_LABELS(t).WARRANTY}</option>
                  <option value="CONTRACT_REQUIRED">{TYPE_LABELS(t).CONTRACT_REQUIRED}</option>
                  <option value="MAINTENANCE_ONLY">{TYPE_LABELS(t).MAINTENANCE_ONLY}</option>
                  <option value="MAINTENANCE_AND_PARTS">{TYPE_LABELS(t).MAINTENANCE_AND_PARTS}</option>
                  <option value="MAINTENANCE_AND_PRINTING">{TYPE_LABELS(t).MAINTENANCE_AND_PRINTING}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="period" className="block text-sm font-medium text-slate-700">{t("ui.period")}</label>
                <select id="period" value={form.billingCycle} onChange={(e) => {
                  const nextCycle = e.target.value;
                  const nextStart = form.startDate || todayInputDate();
                  updateEndDateFromCycle(nextStart, nextCycle);
                  setForm((prev) => ({ ...prev, billingCycle: nextCycle, startDate: prev.startDate || nextStart }));
                }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                  <option value="MONTHLY">{BILLING_LABELS(t).MONTHLY}</option>
                  <option value="HALF_YEARLY">{BILLING_LABELS(t).HALF_YEARLY}</option>
                  <option value="QUARTERLY">{BILLING_LABELS(t).QUARTERLY}</option>
                  <option value="YEARLY">{BILLING_LABELS(t).YEARLY}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label htmlFor="contract-start-date" className="block text-sm font-medium text-slate-700">{t("contracts.startDate")}</label>
                <DateField id="contract-start-date" value={form.startDate} onChange={(iso) => {
                  const nextStart = iso;
                  setForm((prev) => ({ ...prev, startDate: nextStart }));
                  if (nextStart) updateEndDateFromCycle(nextStart, form.billingCycle);
                }} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="contract-end-date" className="block text-sm font-medium text-slate-700">{t("contracts.endDate")}</label>
                <DateField id="contract-end-date" value={form.endDate} onChange={(iso) => setForm({ ...form, endDate: iso })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required />
                {form.startDate && form.endDate && form.endDate < form.startDate && (
                  <p className="text-xs text-red-600">{t("ui.theEndDateMustBe")}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="value" className="block text-sm font-medium text-slate-700">{t("contracts.value")}</label>
                <input id="value" type="number" min="0" step="0.01" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" required />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="contract-amount-paid" className="block text-sm font-medium text-slate-700">{t("ui.paid_6")}</label>
                <input
                  id="contract-amount-paid"
                  type="number"
                  min="0"
                  step="0.01"
                  value={form.amountPaid}
                  max={form.value || undefined}
                  onChange={(e) => {
                    const v = e.target.value;
                    const cap = Number(form.value);
                    if (v !== "" && cap > 0 && Number(v) > cap) {
                      setForm({ ...form, amountPaid: String(cap) });
                    } else {
                      setForm({ ...form, amountPaid: v });
                    }
                  }}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {form.value && Number(form.value) > 0 && Number(form.amountPaid) === Number(form.value) && (
                  <p className="text-xs text-amber-700">{t("ui.theMaximumPaidEqualsThe", { p1: form.value })}</p>
                )}
              </div>
              <div className="space-y-1.5">
                <label htmlFor="paymentType_2" className="block text-sm font-medium text-slate-700">{t("ui.paymentType_2")}</label>
                <select id="paymentType_2" value={form.paymentMethod === "CASH" ? "CASH" : "CREDIT"} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500">
                  {PAYMENT_METHOD_OPTIONS.map((key) => (<option key={key} value={key}>{PAYMENT_METHOD_LABELS(t)[key]}</option>))}
                </select>
                {/* The choice says what it will do, while the form is still open:
                    a rental contract paid «آجل» books its rent on the customer from
                    the first day and splits it over the billing cycles, and that is
                    not something a reader should discover after saving. */}
                {form.paymentMethod === "CREDIT" && form.contractType === "RENTAL" && (
                  <p className="text-xs text-sky-800">{t("contracts.creditRentWillBook")}</p>
                )}
              </div>
              {!editingId && (
                <div className="space-y-1.5">
                  <label htmlFor="treasuryCollection" className="block text-sm font-medium text-slate-700">{t("ui.treasuryCollection")}</label>
                  <select id="treasuryCollection"
                    value={form.treasuryId}
                    onChange={(e) => setForm({ ...form, treasuryId: e.target.value })}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">{t("ui.theCompanySDefaultTreasury")}</option>
                    {treasuries
                      .filter((tr) => !form.companyId || tr.companyId === form.companyId || tr.companyId === null)
                      .map((tr) => (
                        <option key={tr.id} value={tr.id}>
                          {treasuryOptionLabel(tr, treasuryOwnerNames)}
                          {t("ui.balanceP1Egp", { p1: formatNumberByLocale(tr.currentBalance, locale) })}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4 md:grid-cols-3">
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">{t("ui.total_3")}</div>
                <div className="mt-1 text-lg font-bold text-slate-900">{formatNumberAr(Number(form.value || 0))} </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">{t("ui.paid_7")}</div>
                <div className="mt-1 text-lg font-bold text-emerald-600">{formatNumberAr(Number(form.amountPaid || 0))} </div>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="text-xs text-slate-500">{t("ui.remaining_2")}</div>
                <div className={`mt-1 text-lg font-bold ${remainingAmount < 0 ? "text-red-600" : "text-sky-700"}`}>{formatNumberAr(remainingAmount)} </div>
              </div>
            </div>

            {form.customerId && <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <p className="mb-3 text-sm font-semibold text-slate-700">{t("contracts.coveredMachines")}</p>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {machines.filter(machine => machine.currentOwnerId === form.customerId).map(machine => <label key={machine.id} className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"><input type="checkbox" checked={form.machineIds.includes(machine.id)} onChange={(e) => setForm({ ...form, machineIds: e.target.checked ? [...form.machineIds, machine.id] : form.machineIds.filter(id => id !== machine.id) })} /><span>{machine.serialNumber}{machine.model ? ` · ${machine.model}` : ""}</span></label>)}
                {machines.filter(machine => machine.currentOwnerId === form.customerId).length === 0 && <p className="text-sm text-slate-500">{t("common.noData")}</p>}
              </div>
            </div>}

            <div className="space-y-1.5">
              <label htmlFor="notes" className="block text-sm font-medium text-slate-700">{t("common.notes")}</label>
              <textarea id="notes" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500" rows={3} />
            </div>

            <div className="flex flex-col-reverse gap-3 pt-1 sm:flex-row sm:justify-end">
              <button type="button" onClick={() => { setShowForm(false); setEditingId(null); setForm(makeBlankContractForm()); }} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
              <SubmitButton loading={saving} label={t("common.save")} loadingLabel={t("common.saving")} className="bg-blue-600 hover:bg-blue-700 text-white"><Save size={16} /></SubmitButton>
            </div>
          </form>
      </FormModal>

      <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 md:flex-row md:items-center md:flex-wrap">
          <div className="w-full md:w-80 md:flex-none"><SearchInput value={search} onChange={setSearchInput} placeholder={t("contracts.searchPlaceholder")} /></div>
          {/* A quick filter that arrives from a link (the dashboard tiles) shows in
              this control, not only in the chip beside it: otherwise the box
              reads «الكل» while the list is filtered. */}
          <FilterSelect
            value={urlFilter ? `quick:${urlFilter}` : statusFilter}
            onChange={(v) => {
              if (v.startsWith("quick:")) {
                router.replace(`/contracts?filter=${v.slice(6)}`);
                setStatusFilter("");
                setPage(1);
                return;
              }
              if (urlFilter) router.replace("/contracts");
              setStatusFilter(v);
              setPage(1);
            }}
            options={[
              ...Object.entries(QUICK_FILTER_LABELS(t)).map(([value, label]) => ({ value: `quick:${value}`, label })),
              ...Object.entries(STATUS_LABELS(t)).map(([value, label]) => ({ value, label })),
            ]}
            allLabel={`${t("common.status")} — ${t("common.all")}`}
            className="md:w-44"
          />
          <FilterSelect value={typeFilter} onChange={(v) => { setTypeFilter(v); setPage(1); }} options={CONTRACT_TYPE_OPTIONS(t)} allLabel={`${t("contracts.typeFilter")} — ${t("common.all")}`} className="md:w-44" />
          {companies.length > 1 && (
            <FilterSelect
              value={companyFilter}
              onChange={(v) => { setCompanyFilter(v); setPage(1); }}
              options={companies.map((company) => ({ value: company.id, label: company.nameAr || company.name }))}
              allLabel={`${t("ui.company")} — ${t("common.all")}`}
              className="md:w-44"
            />
          )}
          {/* A filter that arrived from a link has to be visible in the controls:
              otherwise the status box reads «الكل» while the list is filtered. */}
          {urlFilter && (
            <span className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50">
              {t("ui.filterAppliedP1", { p1: QUICK_FILTER_LABELS(t)[urlFilter] || urlFilter })}
              <button
                type="button"
                onClick={() => router.replace("/contracts")}
                className="text-blue-500 hover:text-blue-800"
                aria-label={t("common.resetFilters")}
              >
                ×
              </button>
            </span>
          )}
          {hasActiveFilters && (
            <button onClick={() => { setSearchInput(null); setStatusFilter(""); setTypeFilter(""); }} className="text-sm text-gray-500 hover:text-gray-700 underline">
              {t("common.resetFilters")}
            </button>
          )}
          <div className="flex flex-wrap gap-2 md:ms-auto mt-2 md:mt-0">
            <RefreshButton onRefresh={refresh} refreshing={refreshing} />
            <TablePrintButton
              page="contracts"
              title={t("contracts.title")}
              filename="contracts"
              getRows={exportContracts}
              server={{
                api: "/api/contracts",
                query: {
                  page: 1,
                  pageSize: 2000,
                  q: search,
                  status: statusFilter,
                  type: typeFilter,
                  companyId: companyFilter,
                  filter: urlFilter,
                },
                title: t("contracts.title"),
                columns: [
                  { label: t("contracts.contractNumber"), key: "contractNumber", nowrap: true },
                  { label: t("serviceRequests.customer"), key: "customer.name" },
                  { label: t("common.company"), key: "company.nameAr", fallback: "company.name" },
                  { label: t("contracts.type"), key: "type" },
                  { label: t("common.status"), key: "status", labels: STATUS_LABELS(t) },
                  { label: t("contracts.value"), key: "value", type: "money" },
                  { label: t("contracts.startDate"), key: "startDate", type: "date" },
                  { label: t("contracts.endDate"), key: "endDate", type: "date" },
                  { label: t("contracts.machines"), key: "_count.machines", type: "count" },
                ],
                totalOf: ["value"],
                back: "/contracts",
              }}
            />
            <ExportButton filename="contracts" columnTypes={["text", "text", "text", "text", "number", "date", "date", "number"]} getExport={exportContracts} disabled={total === 0} />
          </div>
        </div>
        {loading ? (
          <div className="flex min-h-[320px] w-full items-center justify-center px-4 py-8">
            <><ListSkeleton columns={7} /><SlowRequestHint /></>
          </div>
        ) : loadError ? (
          <ListErrorState message={loadError} retryLabel={t("common.retry")} onRetry={() => { setLoading(true); void refresh(); }} />
        ) : contracts.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex min-h-[200px] items-center justify-center">
            <p className="text-sm text-gray-400">{t("common.noData")}</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px]">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.contractNumber")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("serviceRequests.customer")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.company")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.type")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.status")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.value")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.startDate")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.endDate")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("contracts.machines")}</th>
                  <th className="px-4 py-3 text-start text-sm font-medium text-gray-500">{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
              {paged.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-gray-400">{t("common.noData")}</td>
                </tr>
              )}
                {paged.map((c) => (
                  <tr key={c.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3 text-sm font-medium">{c.contractNumber}</td>
                    <td className="px-4 py-3 text-sm">{c.customer.name}</td>
                    <td className="px-4 py-3 text-sm">{c.company?.nameAr || c.company?.name || "—"}</td>
                    <td className="px-4 py-3"><span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${contractTypeColors[c.contractType] || ""}`}>{TYPE_LABELS(t)[c.contractType] || c.contractType}</span></td>
                    <td className="px-4 py-3"><span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${statusColors[effectiveStatus(c)] || ""}`}>{STATUS_LABELS(t)[effectiveStatus(c)] || c.status}</span></td>
                    <td className="px-4 py-3 text-sm">{formatNumberAr(c.value)}</td>
                    <td className="px-4 py-3 text-sm"><DateOnlyCell value={c.startDate} /></td>
                    <td className="px-4 py-3 text-sm"><DateOnlyCell value={c.endDate} /></td>
                    <td className="px-4 py-3 text-sm text-center">{c.machines.length}</td>
                    <td className="px-4 py-3 text-sm">
                      <div className="flex flex-wrap gap-2">
                        <button onClick={() => openView(c)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.view")}>
                          <Eye size={14} />{t("common.view")}
                        </button>
                        {canEdit && <button onClick={() => openEdit(c)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50" title={t("common.edit")}>
                          <Pencil size={14} />{t("common.edit")}
                        </button>}
                        <PrintMenu type="contract" id={c.id} />
                        {canEdit && <button onClick={() => handleStatusToggle(c.id, c.status)} className={`text-xs hover:underline ${c.status === "ACTIVE" ? "text-red-600" : "text-green-600"}`}>
                          {c.status === "ACTIVE" ? t("contracts.terminate") : t("contracts.activate")}
                        </button>}
                        {canDelete && <RowAction label={t("common.delete")} icon={<Trash2 size={14} />} onClick={() => handleDelete(c.id)} tone="danger" />}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination currentPage={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={total} pageSize={PAGE_SIZE} />
      </div>

      <FormModal open={!!viewingContract} onClose={() => setViewingContract(null)} title={`${t("common.view")} — ${viewingContract?.contractNumber || ""}`} wide>
        {viewingContract && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("contracts.contractNumber")}</label>
                <p className="text-sm text-slate-900">{viewingContract.contractNumber}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("serviceRequests.customer")}</label>
                <p className="text-sm text-slate-900">{viewingContract.customer.name}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("common.company")}</label>
                <p className="text-sm text-slate-900">{viewingContract.company?.nameAr || viewingContract.company?.name || "—"}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("contracts.type")}</label>
                <p className="text-sm text-slate-900">{TYPE_LABELS(t)[viewingContract.contractType]}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("common.status")}</label>
                <span className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-medium ${statusColors[effectiveStatus(viewingContract)]}`}>{STATUS_LABELS(t)[effectiveStatus(viewingContract)]}</span>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("contracts.startDate")}</label>
                <p className="text-sm text-slate-900"><DateOnlyCell value={viewingContract.startDate} /></p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("contracts.endDate")}</label>
                <p className="text-sm text-slate-900"><DateOnlyCell value={viewingContract.endDate} /></p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("contracts.value")}</label>
                <p className="text-sm text-slate-900">{formatNumberAr(viewingContract.value)}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("ui.paid_7")}</label>
                <p className="text-sm text-slate-900">{formatNumberAr(viewingContract.amountPaid)}</p>
              </div>
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("ui.paymentType_2")}</label>
                <p className="text-sm text-slate-900">{PAYMENT_METHOD_LABELS(t)[viewingContract.paymentMethod]}</p>
              </div>
            </div>
            {viewingContract.notes && (
              <div className="space-y-1.5">
                <label className="block text-sm font-medium text-slate-500">{t("common.notes")}</label>
                <p className="text-sm text-slate-900">{viewingContract.notes}</p>
              </div>
            )}
            {rentSchedule && rentSchedule.rows.length === 0 && (
              // The panel answers even when there is no schedule: a contract that
              // is not a deferred rent says so, instead of leaving a reader
              // hunting a section that is not there.
              <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                {t("contracts.rentNoSchedule")}
              </p>
            )}
            {rentSchedule && rentSchedule.rows.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <label className="block text-sm font-medium text-slate-500">{t("contracts.rentScheduleTitle")}</label>
                  <span className="text-xs text-slate-600">
                    {t("contracts.rentTotalDue")}: <span className="font-semibold tabular-nums">{formatNumberAr(rentSchedule.scheduledTotal)}</span>
                    {" · "}
                    {t("contracts.rentCollected")}: <span className="font-semibold tabular-nums">{formatNumberAr(rentSchedule.collected)}</span>
                    {" · "}
                    {t("contracts.rentRemaining")}: <span className="font-semibold tabular-nums">{formatNumberAr(Math.max(0, rentSchedule.scheduledTotal - rentSchedule.collected))}</span>
                  </span>
                </div>
                <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">{t("contracts.rentScheduleNote")}</p>
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50 text-xs text-slate-600">
                      <tr>
                        <th className="px-2 py-1.5 text-right font-medium">{t("contracts.rentCycle")}</th>
                        <th className="px-2 py-1.5 text-right font-medium">{t("contracts.rentDueDate")}</th>
                        <th className="px-2 py-1.5 text-left font-medium">{t("contracts.rentAmount")}</th>
                        <th className="px-2 py-1.5 text-left font-medium">{t("contracts.rentPaid")}</th>
                        <th className="px-2 py-1.5 text-left font-medium">{t("contracts.rentRemaining")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rentSchedule.rows.map((row, index) => (
                        <tr key={row.sequence} className={index % 2 === 1 ? "bg-slate-50/50" : ""}>
                          <td className="px-2 py-1.5 text-right text-slate-700">{row.sequence}</td>
                          <td className="px-2 py-1.5 text-right text-slate-700"><DateOnlyCell value={row.dueDate} /></td>
                          <td className="px-2 py-1.5 text-left tabular-nums text-slate-800">{formatNumberAr(row.amount)}</td>
                          <td className="px-2 py-1.5 text-left tabular-nums text-emerald-700">{row.paid > 0 ? formatNumberAr(row.paid) : "—"}</td>
                          <td className={`px-2 py-1.5 text-left tabular-nums ${row.remaining > 0 ? "text-amber-800" : "text-slate-400"}`}>{row.remaining > 0 ? formatNumberAr(row.remaining) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {rentSchedule.collected === 0 && (
                  <p className="text-xs text-slate-600">{t("contracts.rentNothingCollected")}</p>
                )}
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" onClick={() => setViewingContract(null)} className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-700 transition hover:bg-gray-50">{t("common.cancel")}</button>
            </div>
          </div>
        )}
      </FormModal>

      <ImportDialog
        open={showImport}
        onClose={() => setShowImport(false)}
        entity="contracts"
        title={`${t("common.import")} — ${t("contracts.title")}`}
        onImported={() => { void refresh(); }}
      />

      <ImpactPreviewDialog
        open={Boolean(createPreview)}
        preview={createPreview}
        busy={saving}
        confirmLabel={locale === "en" ? "Save the contract" : "احفظ العقد"}
        onCancel={() => {
          if (saving) return;
          setCreatePreview(null);
        }}
        onConfirm={() => {
          setCreatePreview(null);
          void handleCreate(undefined, true);
        }}
      />

      <ImpactPreviewDialog
        open={Boolean(deletePreview)}
        preview={deletePreview}
        busy={contractDeleteBusy}
        confirmLabel={locale === "en" ? "Delete the contract" : "امسح العقد"}
        onCancel={() => {
          if (contractDeleteBusy) return;
          setDeletePreview(null);
        }}
        onConfirm={() => {
          setDeletePreview(null);
          void handleContractDelete(deletePreviewReason, true);
        }}
      />

      <ImpactPreviewDialog
        open={Boolean(updatePreview)}
        preview={updatePreview}
        busy={saving}
        confirmLabel={locale === "en" ? "Save the changes" : "احفظ التعديل"}
        onCancel={() => {
          if (saving) return;
          setUpdatePreview(null);
        }}
        onConfirm={() => {
          setUpdatePreview(null);
          void handleUpdate(undefined, true);
        }}
      />
      <GuardedDeleteDialog
        open={Boolean(contractDelete)}
        title={t("common.delete")}
        subject={contractDelete?.number}
        consequences={[
          contractDelete && contractDelete.collected > 0
            ? t("contracts.deleteConsequenceReversesReceipt", { p1: formatNumberByLocale(contractDelete.collected, locale) })
            : t("contracts.deleteConsequenceNoCollection"),
          t("contracts.deleteConsequenceVisits"),
          contractDelete && contractDelete.machines > 0
            ? t("contracts.deleteConsequenceMachines", { p1: String(contractDelete.machines) })
            : t("contracts.deleteConsequenceNoMachines"),
        ]}
        confirmLabel={t("common.delete")}
        busyLabel={t("common.deleting")}
        placeholder={t("contracts.exampleContractOpenedByMistake")}
        busy={contractDeleteBusy}
        onCancel={() => setContractDelete(null)}
        onConfirm={(reason) => void handleContractDelete(reason)}
      />
    </div>
  );
}
