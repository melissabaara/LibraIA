"use client";

import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type DataTableRow = Record<string, unknown>;

export type DataTableColumn = {
  /** Access key; supports dotted paths ("owner.name"). */
  key: string;
  label: string;
  /** Visible by default (unset = visible). */
  defaultVisible?: boolean;
  /** Custom cell. Without it the raw value is shown. */
  render?: (row: DataTableRow) => ReactNode;
  /** Vertical alignment (default `middle`: centred in the row). */
  align?: "middle" | "top" | "bottom";
  /** Makes the header clickable: the click sorts on this column. */
  sortable?: boolean;
  /** Field sent to the server for sorting (when different from `key`). */
  sortKey?: string;
};

/** Applied sort: the field and its direction. */
export type DataTableSort = { field: string; direction: "asc" | "desc" };

// Whole class names on purpose: Tailwind scans the source, a dynamically built class is never generated.
const ALIGN_CLASSES = { middle: "align-middle", top: "align-top", bottom: "align-bottom" } as const;

type DataTableProps = {
  columns: DataTableColumn[];
  rows: DataTableRow[];
  emptyMessage: string;
  /** Rich content replacing the message (e.g. a "no result for your search" block). */
  emptyContent?: ReactNode;
  getRowId?: (row: DataTableRow, index: number) => string;
  /** Keys of columns with potentially wide content: wrap + max width instead of stretching the table. */
  wrapColumns?: string[];
  wrapMaxWidth?: string;
  /** Applied sort: draws the arrow on the sorted column. */
  sort?: DataTableSort | null;
  /** Called when a `sortable` header is clicked. */
  onSort?: (field: string) => void;
  /** True while the server loads: a skeleton instead of the empty message. */
  loading?: boolean;
  /**
   * Non-empty = loading failed: the table body becomes this content. An error
   * hides stale rows, old data must never pass for current data.
   */
  error?: ReactNode;
  loadingRows?: number;
};

function resolvePath(row: DataTableRow, path: string): unknown {
  return path.split(".").reduce<unknown>((acc, part) => {
    if (acc !== null && typeof acc === "object" && part in acc) return (acc as DataTableRow)[part];
    return undefined;
  }, row);
}

export function DataTable({
  columns,
  rows,
  emptyMessage,
  emptyContent,
  getRowId,
  wrapColumns = [],
  wrapMaxWidth = "max-w-xs",
  sort = null,
  onSort,
  loading = false,
  error,
  loadingRows = 6,
}: DataTableProps) {
  const [visibleKeys, setVisibleKeys] = useState<string[]>(() =>
    columns.filter((col) => col.defaultVisible !== false).map((col) => col.key),
  );
  const visibleColumns = columns.filter((col) => visibleKeys.includes(col.key));

  const toggleColumn = (key: string, checked: boolean) =>
    setVisibleKeys((prev) => {
      if (checked) return prev.includes(key) ? prev : [...prev, key];
      return prev.length <= 1 ? prev : prev.filter((k) => k !== key); // the last visible column stays
    });

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className="rounded-xl bg-white dark:bg-slate-900">
              Columns
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {columns.map((col) => (
              <DropdownMenuCheckboxItem
                key={col.key}
                checked={visibleKeys.includes(col.key)}
                onCheckedChange={(checked) => toggleColumn(col.key, checked)}
                onSelect={(event) => event.preventDefault()} // keep the menu open while ticking
              >
                {col.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200/80 bg-slate-50/80 text-left dark:border-slate-800 dark:bg-slate-950/40">
              {visibleColumns.map((col) => {
                // The sort sends `col.sortKey ?? col.key`: the active arrow compares that same field.
                const sortField = col.sortKey ?? col.key;
                const sorted = sort?.field === sortField;
                const Icon = sorted ? (sort.direction === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown;
                return (
                  <th key={col.key} className="whitespace-nowrap px-4 py-3 text-left align-middle text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {col.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort(sortField)}
                        title={`Sort by ${col.label.toLowerCase()}`}
                        className={cn("inline-flex items-center gap-1 hover:text-foreground", sorted && "text-foreground")}
                      >
                        {col.label}
                        <Icon className={cn("size-3.5 shrink-0", sorted ? "opacity-100" : "opacity-40")} />
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {error ? (
              <tr>
                <td colSpan={Math.max(visibleColumns.length, 1)} className="px-4 py-6 align-middle">
                  {error}
                </td>
              </tr>
            ) : loading ? (
              // Skeleton: the table never shows "no data" while a request is running.
              Array.from({ length: Math.max(loadingRows, 1) }, (_, line) => (
                <tr key={`skeleton-${line}`} className="border-b last:border-0">
                  {visibleColumns.map((col) => (
                    <td key={col.key} className={cn("px-4 py-2.5", ALIGN_CLASSES[col.align ?? "middle"])}>
                      <div aria-hidden="true" className="h-4 max-w-28 animate-pulse rounded bg-muted" />
                    </td>
                  ))}
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={Math.max(visibleColumns.length, 1)} className="px-4 py-10 text-center align-middle text-muted-foreground">
                  {emptyContent ?? emptyMessage}
                </td>
              </tr>
            ) : (
              rows.map((row, index) => (
                <tr key={getRowId ? getRowId(row, index) : index} className="border-b border-slate-100 last:border-0 hover:bg-indigo-50/30 dark:border-slate-800 dark:hover:bg-indigo-500/5">
                  {visibleColumns.map((col) => {
                    const vertical = ALIGN_CLASSES[col.align ?? "middle"];
                    const cellClass = wrapColumns.includes(col.key)
                      ? `px-4 py-2.5 ${vertical} ${wrapMaxWidth} whitespace-normal break-words`
                      : `px-4 py-2.5 ${vertical}`;
                    if (col.render) {
                      return (
                        <td key={col.key} className={cellClass}>
                          {col.render(row)}
                        </td>
                      );
                    }
                    const value = resolvePath(row, col.key);
                    return (
                      <td key={col.key} className={cellClass}>
                        {value === null || value === undefined || value === "" ? "—" : String(value)}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
