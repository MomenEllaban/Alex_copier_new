"use client";

import { Plus, Trash2 } from "lucide-react";
import { useI18n } from "@/i18n/context";
import SelectWithAdd from "@/components/SelectWithAdd";

/**
 * سطور المصروف — مكوّن واحد لشاشتين.
 *
 * The expenses screen and the cash payment voucher's «مصروف» party are the same
 * records (Momen, 27/12), so they must be entered the same way: one row editor,
 * used by both, instead of a copy on each side that drifts. Each row becomes its
 * own expense and its own voucher; the save ties them with one batch reference.
 */
export type ExpenseRowValue = {
  key: string;
  categoryId: string;
  category: string;
  description: string;
  amount: string;
};

export type ExpenseCategoryOption = { id: string; name: string };

export function makeExpenseRow(key: string): ExpenseRowValue {
  return { key, categoryId: "", category: "", description: "", amount: "" };
}

export function ExpenseRowsEditor({
  rows,
  onRowsChange,
  categories,
  companyId,
  companies,
  editing = false,
  maxRows = 50,
  invalidRowIndex = null,
  onCategoryAdded,
  showTotal = true,
}: {
  rows: ExpenseRowValue[];
  onRowsChange: (rows: ExpenseRowValue[]) => void;
  categories: ExpenseCategoryOption[];
  companyId?: string | null;
  companies?: Array<{ id: string; name: string }>;
  editing?: boolean;
  maxRows?: number;
  invalidRowIndex?: number | null;
  onCategoryAdded?: (item: { id: string; name: string; companyId?: string | null }) => void;
  showTotal?: boolean;
}) {
  const { t, locale } = useI18n();
  const patch = (key: string, values: Partial<ExpenseRowValue>) =>
    onRowsChange(rows.map((row) => (row.key === key ? { ...row, ...values } : row)));
  const selectCategory = (key: string, categoryId: string) => {
    const category = categories.find((entry) => entry.id === categoryId);
    patch(key, { categoryId, category: category?.name || "" });
  };
  const addRow = () => {
    if (rows.length >= maxRows) return;
    onRowsChange([...rows, makeExpenseRow(`expense-row-${Date.now()}-${rows.length}`)]);
  };
  const removeRow = (key: string) => {
    if (rows.length === 1) return;
    onRowsChange(rows.filter((row) => row.key !== key));
  };
  const total = rows.reduce((sum, row) => sum + (Number(row.amount) || 0), 0);

  return (
    <div className="space-y-3">
      {!editing && (
        <div className="hidden gap-3 px-1 text-xs font-medium text-slate-500 md:grid md:grid-cols-[1.25fr_0.7fr_1.3fr]">
          <span>{t("finance.category")}</span>
          <span>{t("common.amount")}</span>
          <span>{t("common.description")}</span>
        </div>
      )}

      {rows.map((row, index) => (
        <div key={row.key} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
          <div className="mb-2.5 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
              <span className="flex h-5 min-w-5 items-center justify-center rounded-md bg-white px-1.5 text-xs text-slate-500 ring-1 ring-slate-200">
                {index + 1}
              </span>
              {t("finance.rowNumber")}
            </span>
            {!editing && rows.length > 1 && (
              <button
                type="button"
                onClick={() => removeRow(row.key)}
                title={t("finance.removeRow")}
                aria-label={t("finance.removeRow")}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2 py-1 text-xs font-medium text-red-600 transition hover:bg-red-50"
              >
                <Trash2 size={13} />
                {t("common.remove")}
              </button>
            )}
          </div>
          <div className="grid gap-3 md:grid-cols-[1.25fr_0.7fr_1.3fr]">
            <SelectWithAdd
              hideLabel
              value={row.categoryId}
              onChange={(value: string) => selectCategory(row.key, value)}
              options={categories.map((category) => ({ value: category.id, label: category.name }))}
              placeholder={t("finance.selectCategory")}
              buttonTitle={t("finance.addCategory")}
              required
              disabled={!companyId}
              quickAddTitle={t("finance.addCategory")}
              quickAddFields={[
                { key: "name", label: t("finance.categoryName"), required: true },
                {
                  key: "companyId",
                  label: t("common.company"),
                  type: "select",
                  required: true,
                  options: (companies ?? []).map((company) => ({ value: company.id, label: company.name })),
                },
              ]}
              quickAddDefaults={{ companyId: companyId ?? undefined }}
              quickAddEndpoint="/api/expense-categories"
              onQuickAddSuccess={(item: { id: string; name: string; companyId?: string | null }) => {
                onCategoryAdded?.({ id: item.id, name: item.name, companyId: item.companyId ?? companyId ?? null });
                patch(row.key, { categoryId: item.id, category: item.name });
              }}
            />
            {invalidRowIndex === index && !row.categoryId && !row.category.trim() && (
              <p className="text-xs text-red-600 md:col-span-3" role="alert">{`اختار «${t("ui.expenseCategory")}»`}</p>
            )}
            <input
              type="number"
              value={row.amount}
              onChange={(e) => patch(row.key, { amount: e.target.value })}
              placeholder={t("common.amount")}
              aria-label={t("common.amount")}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              required
              min="0"
              step="0.01"
            />
            {invalidRowIndex === index && (!Number.isFinite(Number(row.amount)) || Number(row.amount) <= 0) && (
              <p className="text-xs text-red-600" role="alert">{t("finance.invalidRow")}</p>
            )}
            <textarea
              value={row.description}
              onChange={(e) => patch(row.key, { description: e.target.value })}
              placeholder={t("common.description")}
              aria-label={t("common.description")}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
              rows={2}
              required
            />
            {invalidRowIndex === index && !row.description.trim() && (
              <p className="text-xs text-red-600" role="alert">{`اكتب «${t("common.description")}»`}</p>
            )}
          </div>
        </div>
      ))}

      {!editing && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addRow}
            disabled={rows.length >= maxRows}
            className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 transition hover:bg-blue-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={15} />
            {t("finance.addRow")}
          </button>
          {showTotal && (
            <span className="text-xs text-slate-500">
              {t("finance.batchCount")}: <strong className="text-slate-800">{rows.length}</strong>
              {" · "}
              {t("finance.batchTotal")}: <strong className="text-slate-900">{`${new Intl.NumberFormat(locale === "en" ? "en-EG" : "ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(total)} ${t("ui.egp")}`}</strong>
            </span>
          )}
        </div>
      )}
    </div>
  );
}
