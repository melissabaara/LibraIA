"use client";

import { Bell, BookOpen, CalendarClock, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormDialog } from "@/components/form-dialog";
import { BookCover } from "@/components/library/book-cover";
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
type BookOption = { id: string; title: string; author: string; isbn: string };
type Page<T> = { count: number; results: T[] };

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
  // Refreshed with each load so the "Past" badge never reads the clock during render.
  const [now, setNow] = useState(0);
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
    if (result.ok) {
      setReminders(result.data.results);
      setNow(Date.now());
    }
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

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-6 overflow-auto px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Bell className="size-3.5" /> Your reading rhythm
          </p>
          <h1 className="font-serif text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-slate-50">
            Reminders
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Never lose your place. Only you can see your reminders; each one must be in the future and cannot be duplicated.
          </p>
        </div>
        <Button
          onClick={() => setEditing("new")}
          className="h-10 rounded-xl px-4 shadow-sm shadow-indigo-600/20"
        >
          <Plus className="size-4" /> New reminder
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="relative min-w-56 flex-1 sm:max-w-md">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <Input
            type="search"
            className="h-10 rounded-xl border-slate-200 bg-slate-50/70 pl-10 text-sm placeholder:text-slate-400 focus-visible:bg-white dark:border-slate-700 dark:bg-slate-950/40"
            placeholder="Search reminders..."
            aria-label="Search reminders"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-2.5 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 has-checked:border-indigo-200 has-checked:bg-indigo-50 has-checked:text-indigo-700 dark:border-slate-700 dark:bg-slate-950/40 dark:text-slate-300 dark:hover:bg-slate-800 dark:has-checked:border-indigo-500/40 dark:has-checked:bg-indigo-500/15 dark:has-checked:text-indigo-200">
          <input
            type="checkbox"
            className="size-4 accent-indigo-600"
            checked={upcoming}
            onChange={(event) => setUpcoming(event.target.checked)}
          />
          Upcoming only
        </label>
      </div>

      {error ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-10 text-center text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          {error}
        </div>
      ) : loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <div
              key={index}
              className="flex animate-pulse gap-4 rounded-2xl border border-slate-200/70 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="aspect-[3/4] w-20 shrink-0 rounded-lg bg-slate-200 dark:bg-slate-800" />
              <div className="flex-1 space-y-2 py-1">
                <div className="h-3 w-16 rounded-full bg-slate-200 dark:bg-slate-800" />
                <div className="h-5 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-4/5 rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : reminders.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900/40">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Bell className="size-6" />
          </div>
          <p className="font-serif text-xl font-semibold text-slate-800 dark:text-slate-100">
            {query || upcoming ? "No reminder matches." : "No reminder yet."}
          </p>
          <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
            {query || upcoming
              ? "Try another search or include past reminders."
              : "Create one above, or simply ask Libra in the chat."}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {reminders.map((reminder) => {
            const past = new Date(reminder.remind_at).getTime() < now;
            const book = reminder.book ? books.find((item) => item.id === reminder.book) : undefined;
            const coverTitle = book?.title ?? reminder.book_title;
            return (
              <article
                key={reminder.id}
                className={cn(
                  "group flex gap-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition-all duration-300 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-indigo-950/5 dark:border-slate-800 dark:bg-slate-900",
                  past && "opacity-80",
                )}
              >
                <div className="aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-lg bg-slate-100 shadow-md sm:w-24 dark:bg-slate-800">
                  {coverTitle ? (
                    <BookCover title={coverTitle} author={book?.author} isbn={book?.isbn} compact />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-100 via-white to-violet-100 text-indigo-500 dark:from-indigo-500/20 dark:via-slate-900 dark:to-violet-500/20 dark:text-indigo-300">
                      <CalendarClock className="size-6" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                          past
                            ? "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                            : "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300",
                        )}
                      >
                        {past ? "Past" : "Upcoming"}
                      </span>
                      <h3
                        className={cn(
                          "mt-1.5 line-clamp-2 font-serif text-lg font-bold leading-snug text-slate-800 dark:text-slate-100",
                          past && "text-slate-500 line-through decoration-slate-300 dark:text-slate-400",
                        )}
                        title={reminder.title}
                      >
                        {reminder.title}
                      </h3>
                    </div>
                    <div className="flex shrink-0 gap-0.5">
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Edit ${reminder.title}`}
                        title="Edit"
                        className="size-8 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                        onClick={() => setEditing(reminder)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${reminder.title}`}
                        title="Delete"
                        className="size-8 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        onClick={() => setToDelete(reminder)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>

                  <p className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <CalendarClock className="size-3.5 shrink-0" />
                    {formatDate(reminder.remind_at)}
                  </p>

                  {reminder.note && (
                    <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                      {reminder.note}
                    </p>
                  )}

                  {reminder.book_title && (
                    <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <BookOpen className="size-3.5 shrink-0" />
                      <span className="truncate">{reminder.book_title}</span>
                    </p>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {editing && (
        <FormDialog
          key={editing === "new" ? "new" : editing.id}
          open
          onOpenChange={(open) => !open && setEditing(null)}
          title={editing === "new" ? "New reminder" : "Edit reminder"}
          description="Pick a future date and time. Add a book to keep your reading notes close."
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
