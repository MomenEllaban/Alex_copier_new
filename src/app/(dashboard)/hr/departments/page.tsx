"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { formatNumberByLocale } from "@/lib/format-number";
import { useI18n } from "@/i18n/context";
import { errorMessage } from "@/lib/prisma-errors";
import PrinterLoader from "@/components/PrinterLoader";
import Pagination from "@/components/Pagination";
import FormModal from "@/components/FormModal";
import SubmitButton from "@/components/SubmitButton";
import RefreshButton from "@/components/RefreshButton";
import StatsCards from "@/components/StatsCards";
import ExportButton from "@/components/ExportButton";
import { buildPrintTable, printHtmlPage } from "@/lib/print-document";
import { Printer } from "lucide-react";
import { useConfirm, useToast } from "@/components/UIProvider";
import GuardedDeleteDialog from "@/components/GuardedDeleteDialog";
import RowAction from "@/components/RowAction";
import { dedupeJobTitles, summarizeDepartmentEmployeeCounts } from "@/lib/hr-department-summary";
import { Building2, Plus, Briefcase, Users, Pencil, Trash2 } from "lucide-react";
import { usePermissions } from "@/components/PermissionsProvider";
import { SectionIcon } from "@/components/design/PageSurface";
import { SECTION_THEME } from "@/components/design/sections";

interface Department {
  id: string;
  code: string;
  name: string;
  nameAr?: string | null;
  companyId?: string | null;
  _count?: { Employees: number };
}

interface Company {
  id: string;
  name: string;
  nameAr?: string | null;
}

interface JobTitle {
  id: string;
  code: string;
  title: string;
  titleAr?: string | null;
  departmentId?: string | null;
  companyId?: string | null;
  Department?: { name: string; nameAr?: string | null } | null;
}

export default function DepartmentsPage() {
  const { t, dir, locale } = useI18n();
  const { success: toastSuccess, error: toastError } = useToast();
  const confirmAction = useConfirm();
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  // Deleting a department is a structural change, so the dialog says who loses
  // their department and asks why (T3).
  const [deptDelete, setDeptDelete] = useState<Department | null>(null);
  const [deptDeleteBusy, setDeptDeleteBusy] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [noDepartmentCount, setNoDepartmentCount] = useState(0);
  const [jobTitles, setJobTitles] = useState<JobTitle[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [deptPage, setDeptPage] = useState(1);
  const [jobPage, setJobPage] = useState(1);

  const PAGE_SIZE = 25;

  // The screen is readable by roles that may not write to it: adding and
  // deleting departments and job titles follows the hrSettings matrix.
  const { canAct } = usePermissions();
  const canAdd = canAct("hrSettings", "add");
  const canEdit = canAct("hrSettings", "edit");
  const canDelete = canAct("hrSettings", "delete");

  const [showDeptModal, setShowDeptModal] = useState(false);
  const [showJobModal, setShowJobModal] = useState(false);
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState("");

  const [deptForm, setDeptForm] = useState({ code: "", name: "", nameAr: "", companyId: "" });
  const [jobForm, setJobForm] = useState({ code: "", title: "", titleAr: "", departmentId: "", companyId: "" });

  // A promise chain rather than `async`/`await`: the mount effect calls this, and
  // a direct async call from an effect body is a second synchronous render pass
  // (the `setState`-in-effect rule). Here every state change lands in a
  // callback, so the first paint happens once.
  //
  // `loading` already starts true, so only the reload path flips it on; doing it
  // here instead would set state synchronously inside the mount effect.
  const fetchData = useCallback(() => {
    Promise.all([
      fetch("/api/hr/departments", { cache: "no-store" }),
      fetch("/api/hr/job-titles", { cache: "no-store" }),
      fetch("/api/companies", { cache: "no-store" }),
    ])
      .then(async ([dRes, jRes, cRes]) => {
        if (dRes.ok) {
          const departmentData = await dRes.json();
          setDepartments(Array.isArray(departmentData) ? departmentData : departmentData.departments ?? []);
          setNoDepartmentCount(Array.isArray(departmentData) ? 0 : Number(departmentData.noDepartmentCount) || 0);
        }
        if (jRes.ok) setJobTitles(dedupeJobTitles(await jRes.json()));
        if (cRes.ok) {
          const companyData = await cRes.json();
          if (Array.isArray(companyData)) setCompanies(companyData);
        }
      })
      .catch((err: unknown) => {
        console.error("Error loading departments & job titles:", err);
        toastError(t("hr.departments.toastLoadFailed"));
      })
      .finally(() => {
        setLoading(false);
      });
  }, [t, toastError]);

  // Refetches after a save, where the list should show its spinner again.
  const reload = () => {
    setLoading(true);
    fetchData();
  };

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreateDept = (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setFormError("");

    if (!deptForm.code || !deptForm.name || !deptForm.nameAr.trim()) {
      setFormError(t("ui.theDepartmentSCodeEnglish"));
      return;
    }

    // The same code may exist in another company, so the company has to be
    // chosen explicitly instead of falling back to the signed-in user's.
    if (!editingDeptId && !deptForm.companyId) {
      setFormError(t("ui.chooseTheCompanyTheDepartment"));
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch(editingDeptId ? `/api/hr/departments/${editingDeptId}` : "/api/hr/departments", {
          method: editingDeptId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(deptForm),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("hr.departments.toastDeptAddFailed"));

        toastSuccess(editingDeptId ? t("common.updatedSuccessfully") : t("hr.departments.toastDeptAdded"));
        setShowDeptModal(false);
        setEditingDeptId(null);
        setDeptForm({ code: "", name: "", nameAr: "", companyId: "" });
        reload();
      } catch (err) {
        setFormError(errorMessage(err, t("hr.departments.toastAddError")));
      }
    });
  };

  const handleDeleteDept = async (dept: Department) => {
    setDeptDelete(dept);
  };

  const handleDeptDelete = async (reason: string) => {
    const dept = deptDelete;
    if (!dept) return;
    setDeptDeleteBusy(true);
    try {
      const res = await fetch(`/api/hr/departments/${dept.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toastError(data.error || t("ui.couldNotDeleteTheDepartment"));
        return;
      }
      toastSuccess(t("common.deletedSuccessfully"));
      setDeptDelete(null);
      reload();
    } catch {
      toastError(t("ui.couldNotDeleteTheDepartment"));
    } finally {
      setDeptDeleteBusy(false);
    }
  };

  const handleCreateJob = (e: React.FormEvent) => {
    if (e?.defaultPrevented) return;
    e.preventDefault();
    setFormError("");

    if (!jobForm.code || !jobForm.title) {
      setFormError(t("hr.departments.jobValid"));
      return;
    }
    // The API refuses a job title with no company and the dialog had no company
    // field at all, so adding one was impossible.
    if (!jobForm.companyId) {
      setFormError(t("ui.chooseTheCompanyFirst"));
      return;
    }

    startTransition(async () => {
      try {
        const res = await fetch(editingJobId ? `/api/hr/job-titles/${editingJobId}` : "/api/hr/job-titles", {
          method: editingJobId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(jobForm),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || t("hr.departments.toastJobAddFailed"));

        toastSuccess(editingJobId ? t("common.updatedSuccessfully") : t("hr.departments.toastJobAdded"));
        setShowJobModal(false);
        setEditingJobId(null);
        setJobForm({ code: "", title: "", titleAr: "", departmentId: "", companyId: "" });
        reload();
      } catch (err) {
        setFormError(errorMessage(err, t("hr.departments.toastAddError")));
      }
    });
  };

  // The one delete dialog: the job title by name, what happens to the employees
  // filed under it, and the reason.
  const [jobDelete, setJobDelete] = useState<JobTitle | null>(null);
  const [jobDeleteBusy, setJobDeleteBusy] = useState(false);
  const [jobDeleteError, setJobDeleteError] = useState<string | null>(null);

  const handleDeleteJob = (job: JobTitle) => {
    setJobDeleteError(null);
    setJobDelete(job);
  };

  const deleteJob = async (reason: string) => {
    const job = jobDelete;
    if (!job) return;
    setJobDeleteBusy(true);
    setJobDeleteError(null);
    try {
      const res = await fetch(`/api/hr/job-titles/${job.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setJobDeleteError(data.error || t("ui.couldNotDeleteTheJob"));
        return;
      }
      setJobDelete(null);
      toastSuccess(t("common.deletedSuccessfully"));
      reload();
    } catch {
      setJobDeleteError(t("ui.couldNotDeleteTheJob"));
    } finally {
      setJobDeleteBusy(false);
    }
  };

  const departmentCounts = summarizeDepartmentEmployeeCounts(
    departments.map((department) => department._count?.Employees || 0),
    noDepartmentCount,
  );
  const displayDepartments: Department[] = noDepartmentCount > 0
    ? [...departments, { id: "__no_department__", code: "—", name: t("hr.departments.noDepartment"), _count: { Employees: noDepartmentCount } }]
    : departments;
  const deptTotalPages = Math.max(1, Math.ceil(displayDepartments.length / PAGE_SIZE));
  const deptSafePage = Math.min(deptPage, deptTotalPages);
  const pagedDepts = displayDepartments.slice((deptSafePage - 1) * PAGE_SIZE, deptSafePage * PAGE_SIZE);

  const jobTotalPages = Math.max(1, Math.ceil(jobTitles.length / PAGE_SIZE));
  const jobSafePage = Math.min(jobPage, jobTotalPages);
  const pagedJobs = jobTitles.slice((jobSafePage - 1) * PAGE_SIZE, jobSafePage * PAGE_SIZE);

  if (loading) return <PrinterLoader label={t("hr.departments.loading")} />;

  const companyName = (companyId?: string | null) =>
    companies.find((c) => c.id === companyId)?.name ?? "";

  const printJobTitles = async () => {
    const headers = [
      t("hr.departments.jobCodeTh"),
      t("hr.departments.jobTitleTh"),
      t("hr.departments.jobDeptTh"),
    ];
    const body = jobTitles.map((j) => [
      j.code,
      dir === "rtl" ? j.titleAr || j.title : j.title,
      j.Department?.nameAr || j.Department?.name || t("hr.departments.general"),
    ]);
    await printHtmlPage(
      buildPrintTable(t("hr.departments.jobSection"), headers, body, locale, [
        { label: t("ui.rowsPrinted"), value: String(body.length) },
      ]),
      t("hr.departments.jobSection"),
    );
  };

  const exportJobTitles = () => ({
    headers: [
      t("hr.departments.jobCodeTh"),
      t("hr.departments.jobTitleTh"),
      t("hr.departments.jobDeptTh"),
    ],
    rows: jobTitles.map((j) => [
      j.code,
      dir === "rtl" ? j.titleAr || j.title : j.title,
      j.Department?.nameAr || j.Department?.name || t("hr.departments.general"),
    ]),
  });

  const printDepartments = async () => {
    const headers = [
      t("hr.departments.deptCodeTh"),
      t("hr.departments.deptNameTh"),
      t("hr.departments.deptCompanyTh"),
      t("hr.departments.deptCountTh"),
    ];
    const body = displayDepartments.map((d) => [
      d.code,
      dir === "rtl" ? d.nameAr || d.name : d.name,
      companyName(d.companyId) || t("hr.departments.deptCompanyMissing"),
      String(d._count?.Employees || 0),
    ]);
    await printHtmlPage(
      buildPrintTable(t("hr.departments.deptSection"), headers, body, locale, [
        { label: t("ui.rowsPrinted"), value: String(body.length) },
      ]),
      t("hr.departments.deptSection"),
    );
  };

  const exportDepartments = () => ({
    headers: [
      t("hr.departments.deptCodeTh"),
      t("hr.departments.deptNameTh"),
      t("hr.departments.deptCompanyTh"),
      t("hr.departments.deptCountTh"),
    ],
    rows: displayDepartments.map((d) => [
      d.code,
      dir === "rtl" ? d.nameAr || d.name : d.name,
      companyName(d.companyId) || t("hr.departments.deptCompanyMissing"),
      String(d._count?.Employees || 0),
    ]),
  });

  return (
    <div dir={dir} className="space-y-6">
      {/* Header */}
      <div className={`flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 ${SECTION_THEME.payroll.surface} p-6 rounded-xl shadow-sm border ${SECTION_THEME.payroll.border}`}>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2"><SectionIcon section="payroll" size="sm" />
            {t("hr.departments.title")}
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            {t("hr.departments.subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <RefreshButton onRefresh={fetchData} refreshing={loading} />
          {canAdd && <button
            onClick={() => { setFormError(""); setEditingDeptId(null); setDeptForm({ code: "", name: "", nameAr: "", companyId: "" }); setShowDeptModal(true); }}
            className="inline-flex items-center gap-2 bg-blue-600 hover:bg-blue-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
          >
            <Plus size={18} className="shrink-0" />
            {t("hr.departments.addDept")}
          </button>}
          {canAdd && <button
            onClick={() => { setFormError(""); setEditingJobId(null); setJobForm({ code: "", title: "", titleAr: "", departmentId: "", companyId: "" }); setShowJobModal(true); }}
            className="inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white font-medium px-4 py-2.5 rounded-lg shadow-sm transition-colors text-sm"
          >
            <Plus size={18} className="shrink-0" />
            {t("hr.departments.addJobTitle")}
          </button>}
        </div>
      </div>

      <StatsCards
        section="payroll"
        columns={3}
        stats={[
          // Counted the same way as the list below it: the «بدون قسم» bucket is a
          // row in that list, so leaving it out of the card made 19 and 20. The
          // label says which rows it counts so the extra one is not a surprise.
          { label: t("ui.p1NoDepartment", { p1: t("hr.departments.statDepartments") }), value: formatNumberByLocale(displayDepartments.length, locale), icon: <Building2 size={18} />, tone: "sky" },
          { label: t("hr.departments.statJobTitlesRegistered"), value: formatNumberByLocale(jobTitles.length, locale), icon: <Briefcase size={18} />, tone: "green" },
          { label: t("hr.departments.statEmployees"), value: formatNumberByLocale(departmentCounts.total, locale), icon: <Users size={18} />, tone: "purple" },
        ]}
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Departments List */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 space-y-4">
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2 border-b border-gray-100 pb-3">
            <Building2 className="text-blue-600 shrink-0" size={20} />
            {t("hr.departments.deptSection")}
            <span className="ms-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => void printDepartments()}
                disabled={displayDepartments.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Printer size={14} /> {t("ui.print")}
              </button>
              <ExportButton filename="departments" getExport={exportDepartments} disabled={displayDepartments.length === 0} />
            </span>
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                <tr>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.deptCodeTh")}</th>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.deptNameTh")}</th>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.deptCompanyTh")}</th>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.deptCountTh")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {displayDepartments.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="p-6 text-center text-gray-500">
                      {t("hr.departments.noDepts")}
                    </td>
                  </tr>
                ) : (
                  pagedDepts.map((d) => (
                    <tr key={d.id} className="hover:bg-gray-50">
                      <td className="p-2.5 font-bold text-gray-900"><span dir="ltr">{d.code}</span></td>
                      <td className="p-2.5">
                        <div className="font-semibold text-gray-900">{dir === "rtl" ? (d.nameAr || d.name) : d.name}</div>
                      </td>
                      <td className="p-2.5 text-gray-600">
                        {companyName(d.companyId) || t("hr.departments.deptCompanyMissing")}
                      </td>
                      <td className="p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="bg-blue-50 text-blue-700 font-bold px-2 py-0.5 rounded text-xs whitespace-nowrap">
                            {d._count?.Employees || 0} {t("hr.departments.empWord")}
                          </span>
                          {d.id !== "__no_department__" && (
                            <div className="flex items-center gap-1">
                              {/* The word, not only the icon: a row of bare
                                  pencils and bins reads as a missing button, and
                                  the label lived only in an aria-label nobody
                                  sees. */}
                              {canEdit && <RowAction
                                label={t("common.edit")}
                                hint={t("ui.editP1", { p1: d.nameAr || d.name })}
                                icon={<Pencil size={14} className="shrink-0" />}
                                tone="primary"
                                onClick={() => {
                                  setFormError("");
                                  setEditingDeptId(d.id);
                                  setDeptForm({ code: d.code, name: d.name, nameAr: d.nameAr || "", companyId: d.companyId || "" });
                                  setShowDeptModal(true);
                                }}
                              />}
                              {canDelete && <RowAction
                                label={t("common.delete")}
                                hint={t("ui.deleteP1", { p1: d.nameAr || d.name })}
                                icon={<Trash2 size={14} className="shrink-0" />}
                                tone="danger"
                                onClick={() => void handleDeleteDept(d)}
                              />}
                            </div>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={deptSafePage}
            totalPages={deptTotalPages}
            onPageChange={setDeptPage}
            totalItems={displayDepartments.length}
            pageSize={PAGE_SIZE}
          />
        </div>

        {/* Job Titles List */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-6 space-y-4">
          <h2 className="text-lg font-bold text-gray-900 flex items-center gap-2 border-b border-gray-100 pb-3">
            <Briefcase className="text-emerald-600 shrink-0" size={20} />
            {t("hr.departments.jobSection")}
            <span className="ms-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => void printJobTitles()}
                disabled={jobTitles.length === 0}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
              >
                <Printer size={14} /> {t("ui.print")}
              </button>
              <ExportButton filename="job-titles" getExport={exportJobTitles} disabled={jobTitles.length === 0} />
            </span>
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="bg-gray-50 text-gray-700 border-b border-gray-200">
                <tr>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.jobCodeTh")}</th>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.jobTitleTh")}</th>
                  <th className="p-2.5 font-semibold text-start">{t("hr.departments.jobDeptTh")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {jobTitles.length === 0 ? (
                  <tr>
                    <td colSpan={3} className="p-6 text-center text-gray-500">
                      {t("hr.departments.noJobs")}
                    </td>
                  </tr>
                ) : (
                  pagedJobs.map((j) => (
                    <tr key={j.id} className="hover:bg-gray-50">
                      <td className="p-2.5 font-bold text-gray-900"><span dir="ltr">{j.code}</span></td>
                      <td className="p-2.5">
                        <div className="font-semibold text-gray-900">{dir === "rtl" ? (j.titleAr || j.title) : j.title}</div>
                      </td>
                      <td className="p-2.5 text-gray-600">
                        <div className="flex items-center justify-between gap-2">
                          <span>{j.Department?.nameAr || j.Department?.name || t("hr.departments.general")}</span>
                          <div className="flex items-center gap-1">
                            {canEdit && <RowAction
                              label={t("common.edit")}
                              hint={t("ui.editP1", { p1: j.titleAr || j.title })}
                              icon={<Pencil size={14} className="shrink-0" />}
                              tone="primary"
                              onClick={() => {
                                setFormError("");
                                setEditingJobId(j.id);
                                setJobForm({
                                  code: j.code,
                                  title: j.title,
                                  titleAr: j.titleAr || "",
                                  departmentId: j.departmentId || "",
                                  // The company the title already belongs to, so an
                                  // edit never moves it to another company.
                                  companyId: j.companyId || "",
                                });
                                setShowJobModal(true);
                              }}
                            />}
                            {canDelete && <RowAction
                              label={t("common.delete")}
                              hint={t("ui.deleteP1", { p1: j.titleAr || j.title })}
                              icon={<Trash2 size={14} className="shrink-0" />}
                              tone="danger"
                              onClick={() => void handleDeleteJob(j)}
                            />}
                          </div>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={jobSafePage}
            totalPages={jobTotalPages}
            onPageChange={setJobPage}
            totalItems={jobTitles.length}
            pageSize={PAGE_SIZE}
          />
        </div>
      </div>

      {/* Add Department Modal */}
      {showDeptModal && (
        <FormModal
          open={showDeptModal}
          onClose={() => setShowDeptModal(false)}
          title={editingDeptId ? t("hr.departments.editDeptTitle") : t("hr.departments.deptModalTitle")}
        >
          <form noValidate onSubmit={handleCreateDept} className="space-y-4">
            {formError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm font-medium">
                {formError}
              </div>
            )}

            <div>
              <label htmlFor="deptCompanyLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.deptCompanyLabel")}</label>
              <select id="deptCompanyLabel"
                value={deptForm.companyId}
                onChange={(e) => setDeptForm({ ...deptForm, companyId: e.target.value })}
                disabled={!!editingDeptId}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100 disabled:text-gray-500"
              >
                <option value="">{t("hr.departments.deptCompanyPlaceholder")}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <p className="text-xs text-gray-500 mt-1">{t("hr.departments.deptCompanyHint")}</p>
            </div>

            <div>
              <label htmlFor="deptCodeLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.deptCodeLabel")}</label>
              <input id="deptCodeLabel"
                type="text"
                required
                dir="ltr"
                value={deptForm.code}
                onChange={(e) => setDeptForm({ ...deptForm, code: e.target.value.replace(/[^A-Za-z0-9_-]/g, "") })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                placeholder={t("hr.departments.deptCodePlaceholder")}
              />
              <p className="mt-1 text-xs text-gray-500">{t("hr.departments.deptCodeRule")}</p>
            </div>

            <div>
              <label htmlFor="deptNameLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.deptNameLabel")}</label>
              <input id="deptNameLabel"
                type="text"
                required
                value={deptForm.name}
                onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                placeholder={t("hr.departments.deptNamePlaceholder")}
              />
            </div>

            <div>
              <label htmlFor="deptNameArLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.deptNameArLabel")}</label>
              <input id="deptNameArLabel"
                type="text"
                value={deptForm.nameAr}
                onChange={(e) => setDeptForm({ ...deptForm, nameAr: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500"
                placeholder={t("hr.departments.deptNameArPlaceholder")}
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setShowDeptModal(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={isPending} label={t("hr.departments.saveDept")} />
            </div>
          </form>
        </FormModal>
      )}

      {/* Add Job Title Modal */}
      {showJobModal && (
        <FormModal
          open={showJobModal}
          onClose={() => setShowJobModal(false)}
          title={editingJobId ? t("hr.departments.editJobTitle") : t("hr.departments.jobModalTitle")}
        >
          <form noValidate onSubmit={handleCreateJob} className="space-y-4">
            {formError && (
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 text-sm font-medium">
                {formError}
              </div>
            )}

            <div>
              <label htmlFor="jobCompanyLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("ui.company")}</label>
              <select id="jobCompanyLabel"
                required
                value={jobForm.companyId}
                onChange={(e) => setJobForm({ ...jobForm, companyId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500"
              >
                <option value="">{t("ui.chooseTheCompany")}</option>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nameAr || c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="jobCodeLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.jobCodeLabel")}</label>
              <input id="jobCodeLabel"
                type="text"
                required
                value={jobForm.code}
                onChange={(e) => setJobForm({ ...jobForm, code: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500"
                placeholder={t("hr.departments.jobCodePlaceholder")}
              />
            </div>

            <div>
              <label htmlFor="jobTitleLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.jobTitleLabel")}</label>
              <input id="jobTitleLabel"
                type="text"
                required
                value={jobForm.title}
                onChange={(e) => setJobForm({ ...jobForm, title: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500"
                placeholder={t("hr.departments.jobTitlePlaceholder")}
              />
            </div>

            <div>
              <label htmlFor="jobTitleArLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.jobTitleArLabel")}</label>
              <input id="jobTitleArLabel"
                type="text"
                value={jobForm.titleAr}
                onChange={(e) => setJobForm({ ...jobForm, titleAr: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500"
                placeholder={t("hr.departments.jobTitleArPlaceholder")}
              />
            </div>

            <div>
              <label htmlFor="jobDeptLabel" className="block text-xs font-bold text-gray-700 mb-1">{t("hr.departments.jobDeptLabel")}</label>
              <select id="jobDeptLabel"
                value={jobForm.departmentId}
                onChange={(e) => setJobForm({ ...jobForm, departmentId: e.target.value })}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500"
              >
                <option value="">{t("hr.departments.noDept")}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.nameAr || d.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-gray-200">
              <button
                type="button"
                onClick={() => setShowJobModal(false)}
                className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              >
                {t("common.cancel")}
              </button>
              <SubmitButton loading={isPending} label={t("hr.departments.saveJob")} className="bg-emerald-600 hover:bg-emerald-700 text-white" />
            </div>
          </form>
        </FormModal>
      )}
      <GuardedDeleteDialog
        open={Boolean(deptDelete)}
        title={t("common.delete")}
        subject={deptDelete ? (deptDelete.nameAr || deptDelete.name) : undefined}
        consequences={[
          t("hr.departments.deleteConsequenceRecord"),
          deptDelete && (deptDelete._count?.Employees || 0) > 0
            ? t("hr.departments.deleteConsequenceEmployees", { p1: String(deptDelete._count?.Employees || 0) })
            : t("hr.departments.deleteConsequenceNoEmployees"),
        ]}
        confirmLabel={t("common.delete")}
        busyLabel={t("common.deleting")}
        placeholder={t("ui.exampleTheDepartmentWasAddedTwice")}
        busy={deptDeleteBusy}
        onCancel={() => setDeptDelete(null)}
        onConfirm={(reason) => void handleDeptDelete(reason)}
      />

      <GuardedDeleteDialog
        open={Boolean(jobDelete)}
        title={t("common.delete")}
        subject={jobDelete ? `المسمى الوظيفي «${jobDelete.titleAr || jobDelete.title}»` : undefined}
        consequences={[
          t("ui.theJobTitleLeavesTheEmployeeForm"),
          t("ui.employeesHoldingItStayButLoseTheirJobTitle"),
          t("ui.aTitleStillInUseIsRefusedWithItsCount"),
        ]}
        busy={jobDeleteBusy}
        error={jobDeleteError}
        onCancel={() => { setJobDelete(null); setJobDeleteError(null); }}
        onConfirm={deleteJob}
      />
    </div>
  );
}
