"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/data-table";
import { FormDialog } from "@/components/form-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api-fetch";
import { cn } from "@/lib/utils";

type Reminder = {
  id: string;
  title: string;
  note: string;
  remind_at: string;
  book: string | null;
  book_title: string | null;
  created_at: string;
  updated_at: string;
};
type BookOption = { id: string; title: string; author: string };
type Page<T> = { count: number; results: T[] };

const asRows = <T,>(items: T[]) => items as unknown as DataTableRow[];

/** ISO timestamp -> value accepted by `<input type="datetime-local">` (local time). */
function toLocalInput(iso: string): string {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * Reading reminders: private to their owner. All rules (future date, no duplicate,
 * owner only) live in Django (`apps/reading/services.py`); the page only offers the
 * buttons and shows the server's refusals.
 */
export default function RemindersPage() {
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [books, setBooks] = useState<BookOption[]>([]);
  const [query, setQuery] = useState("");
  const [upcoming, setUpcoming] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Reminder | "new" | null>(null);
  const [toDelete, setToDelete] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams({ page_size: "100" });
    if (query) params.set("q", query);
    if (upcoming) params.set("upcoming", "1");
    const result = await apiJson<Page<Reminder>>(`/api/reading/reminders?${params}`, {
      fallback: "Could not load reminders.",
    });
    if (result.ok) setReminders(result.data.results);
    setError(!result.ok && !result.silent ? result.message : null);
    setLoading(false);
  }, [query, upcoming]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    void apiJson<Page<BookOption>>("/api/library/books?page_size=100", {
      fallback: "Could not load books.",
    }).then((result) => {
      if (result.ok) setBooks(result.data.results);
    });
  }, []);

  async function saveReminder(values: Record<string, string>): Promise<string | null> {
    if (!values.remind_at) return "Choose a date and time.";
    const remindAt = new Date(values.remind_at);
    if (Number.isNaN(remindAt.getTime())) return "Choose a valid date and time.";

    const target = editing && editing !== "new" ? editing : null;
    const result = await apiJson<Reminder>(target ? `/api/reading/reminders/${target.id}` : "/api/reading/reminders", {
      method: target ? "PATCH" : "POST",
      json: {
        title: values.title,
        note: values.note ?? "",
        remind_at: remindAt.toISOString(),
        book: values.book || null,
      },
      fallback: "Could not save the reminder.",
    });
    if (!result.ok) return result.message;
    toast.success(target ? "Reminder updated" : "Reminder created");
    await load();
    return null;
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    const result = await apiJson(`/api/reading/reminders/${toDelete.id}`, {
      method: "DELETE",
      fallback: "Could not delete the reminder.",
    });
    setDeleting(false);
    if (result.ok) {
      toast.success("Reminder deleted");
      setToDelete(null);
      await load();
    } else if (!result.silent) {
      toast.error(result.message);
      setToDelete(null);
    }
  }

  const columns: DataTableColumn[] = [
    {
      key: "title",
      label: "Reminder",
      render: (row) => {
        const reminder = row as unknown as Reminder;
        return (
          <div>
            <span className="font-medium">{reminder.title}</span>
            {reminder.note && <p className="line-clamp-2 text-xs text-muted-foreground">{reminder.note}</p>}
            {reminder.book_title && <p className="mt-1 text-xs text-muted-foreground">Book: {reminder.book_title}</p>}
          </div>
        );
      },
    },
    {
      key: "remind_at",
      label: "When",
      render: (row) => {
        const reminder = row as unknown as Reminder;
        const past = new Date(reminder.remind_at).getTime() < Date.now();
        return <span className={cn(past && "text-muted-foreground")}>{formatDate(reminder.remind_at)}</span>;
      },
    },
    {
      key: "actions",
      label: "",
      render: (row) => {
        const reminder = row as unknown as Reminder;
        return (
          <div className="flex justify-end gap-1">
            <Button variant="ghost" size="icon" aria-label={`Edit ${reminder.title}`} onClick={() => setEditing(reminder)}>
              <Pencil className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={`Delete ${reminder.title}`} onClick={() => setToDelete(reminder)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-4 overflow-auto p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Reminders</h1>
          <p className="text-sm text-muted-foreground">
            Your reading reminders. Only you can see them; a reminder must be in the future and cannot be duplicated.
          </p>
        </div>
        <Button onClick={() => setEditing("new")}>
          <Plus className="size-4" /> Reminder
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <Input
          type="search"
          className="max-w-xs"
          placeholder="Search reminders..."
          aria-label="Search reminders"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={upcoming} onChange={(event) => setUpcoming(event.target.checked)} />
          Upcoming only
        </label>
      </div>

      <DataTable
        columns={columns}
        rows={asRows(reminders)}
        getRowId={(row) => (row as unknown as Reminder).id}
        loading={loading}
        error={error ? <p className="text-center text-sm text-destructive">{error}</p> : undefined}
        emptyMessage={
          query || upcoming ? "No reminder matches." : "No reminder yet. Create one, or ask the assistant in the chat."
        }
      />

      {editing && (
        <FormDialog
          key={editing === "new" ? "new" : editing.id}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          title={editing === "new" ? "New reminder" : "Edit reminder"}
          fields={[
            { name: "title", label: "Title", required: true },
            { name: "remind_at", label: "Date and time", type: "datetime-local", required: true },
            { name: "note", label: "Note", type: "textarea" },
            {
              name: "book",
              label: "Book (optional)",
              type: "select",
              options: books.map((book) => ({ value: book.id, label: `${book.title} - ${book.author}` })),
            },
          ]}
          initialValues={
            editing === "new"
              ? {}
              : {
                  title: editing.title,
                  remind_at: toLocalInput(editing.remind_at),
                  note: editing.note,
                  book: editing.book ?? "",
                }
          }
          submitLabel={editing === "new" ? "Create reminder" : "Save changes"}
          onSubmit={saveReminder}
        />
      )}

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete this reminder?"
        description={`"${toDelete?.title ?? ""}" will be removed. This cannot be undone.`}
        confirmLabel="Delete"
        onConfirm={() => void confirmDelete()}
        pending={deleting}
      />
    </div>
  );
}
