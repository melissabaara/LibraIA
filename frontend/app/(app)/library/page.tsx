"use client";

import { BookOpen, Eye, Pencil, Plus, Search, Sparkles, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DocumentPreviewDialog } from "@/components/document-preview";
import { BookCover } from "@/components/library/book-cover";
import { BookForm, type BookPayload } from "@/components/library/book-form";
import type { Book, Loan } from "@/components/library/book-types";
import { TablePagination } from "@/components/table-pagination";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api-fetch";
import { previewableFromSummary, type PreviewableDocument } from "@/lib/document-preview";
import { useRole } from "@/lib/use-role";
import { useServerTable } from "@/lib/use-server-table";
import { cn } from "@/lib/utils";

type Page<T> = { count: number; results: T[] };

const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

const availability = (book: Book) => {
  const ratio = book.copies > 0 ? Math.round((book.available / book.copies) * 100) : 0;
  return Math.max(0, Math.min(100, ratio));
};

/**
 * Library / Bookstore: browse the catalogue as a grid of covers, borrow a book,
 * return it. Admins also manage the catalogue (add, edit, delete, attach a file).
 * All rules live in Django (`apps/library/services.py`); the role only decides
 * what this page shows.
 */
export default function LibraryPage() {
  const { isAdmin } = useRole();
  // `null` = closed, `"new"` = creating, a Book = editing it. Mounted only while open (see BookForm).
  const [editing, setEditing] = useState<Book | "new" | null>(null);
  const [toDelete, setToDelete] = useState<Book | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [preview, setPreview] = useState<PreviewableDocument | null>(null);
  const [tab, setTab] = useState<"catalogue" | "loans">("catalogue");
  // The catalogue is paginated, searched and filtered by Django (see lib/use-server-table.ts).
  const catalogue = useServerTable<Book>({ endpoint: "/api/library/books", syncUrl: true, perPage: 12 });
  const [loans, setLoans] = useState<Loan[]>([]);
  const [loansLoading, setLoansLoading] = useState(true);
  const [loansError, setLoansError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const loadLoans = useCallback(async () => {
    const result = await apiJson<Page<Loan>>("/api/library/loans?active=1&page_size=100", {
      fallback: "Could not load your loans.",
    });
    if (result.ok) setLoans(result.data.results);
    setLoansError(!result.ok && !result.silent ? result.message : null);
    setLoansLoading(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from the server.
    void loadLoans();
  }, [loadLoans]);

  async function act(id: string, url: string, success: string) {
    setBusy(id);
    const result = await apiJson(url, { method: "POST", fallback: "The action failed." });
    setBusy(null);
    if (result.ok) toast.success(success);
    else if (!result.silent) toast.error(result.message); // e.g. "No copy of this book is available right now."
    await Promise.all([catalogue.refresh(), loadLoans()]);
  }

  async function submitBook(book: Book | null, payload: BookPayload): Promise<string | null> {
    const result = await apiJson<Book>(book ? `/api/library/books/${book.id}` : "/api/library/books", {
      method: book ? "PATCH" : "POST",
      json: payload,
      fallback: "Could not save the book.",
    });
    if (!result.ok) return result.message;
    toast.success(book ? "Book updated" : "Book added");
    void catalogue.refresh();
    return null;
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    const result = await apiJson(`/api/library/books/${toDelete.id}`, { method: "DELETE", fallback: "Could not delete the book." });
    setDeleting(false);
    if (result.ok) {
      toast.success(`"${toDelete.title}" deleted`);
      setToDelete(null);
      await catalogue.refresh();
    } else if (!result.silent) {
      // e.g. `book_has_loans`: a book with loans cannot be deleted.
      toast.error(result.message);
      setToDelete(null);
    }
  }

  return (
    <div className="mx-auto flex h-full w-full max-w-7xl flex-col gap-7 overflow-auto px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Sparkles className="size-3.5" /> Your reading space
          </p>
          <h1 className="font-serif text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-slate-50">Bookstore</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            Discover the library, borrow a book and keep every chapter close. Your next great read starts here.
          </p>
        </div>
        {isAdmin && (
          <Button onClick={() => setEditing("new")} className="h-10 rounded-xl px-4 shadow-sm shadow-indigo-600/20">
            <Plus className="size-4" /> Add book
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-grid grid-cols-2 rounded-xl border border-slate-200 bg-white p-1 shadow-sm dark:border-slate-800 dark:bg-slate-900" role="tablist">
          {(
            [
              ["catalogue", "Catalogue"],
              ["loans", `My loans (${loans.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium transition-all",
                tab === id
                  ? "bg-slate-900 text-white shadow-sm dark:bg-slate-100 dark:text-slate-900"
                  : "text-slate-600 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "catalogue" && (
          <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
            {catalogue.count} {catalogue.count === 1 ? "book" : "books"} in the library
          </p>
        )}
      </div>

      {tab === "catalogue" ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-56 flex-1 sm:max-w-xl">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
              <Input
                type="search"
                className="h-11 rounded-xl border-slate-200 bg-white pl-10 text-sm shadow-sm placeholder:text-slate-400 dark:border-slate-800 dark:bg-slate-900"
                placeholder="Search by title, author or ISBN..."
                aria-label="Search books"
                value={catalogue.query}
                onChange={(event) => catalogue.setQuery(event.target.value)}
              />
            </div>
            <label className="flex h-11 cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-4 text-sm font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800">
              <input
                type="checkbox"
                className="size-4 accent-indigo-600"
                checked={catalogue.filters.available === "1"}
                onChange={(event) => catalogue.setFilter("available", event.target.checked ? "1" : "")}
              />
              Available only
            </label>
          </div>

          {catalogue.error ? (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-10 text-center text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
              {catalogue.error}
            </div>
          ) : catalogue.isLoading ? (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 lg:gap-8">
              {Array.from({ length: 8 }, (_, index) => (
                <div key={index} className="animate-pulse rounded-2xl border border-slate-200/70 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="aspect-[3/4] rounded-xl bg-slate-200 dark:bg-slate-800" />
                  <div className="mt-4 h-4 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="mt-2 h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                  <div className="mt-4 h-8 rounded-lg bg-slate-200 dark:bg-slate-800" />
                </div>
              ))}
            </div>
          ) : catalogue.rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900/40">
              <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-300">
                <BookOpen className="size-6" />
              </div>
              <p className="font-serif text-xl font-semibold text-slate-800 dark:text-slate-100">
                {catalogue.hasActiveSearch ? "No book matches your search." : "The shelves are empty."}
              </p>
              <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">
                {catalogue.hasActiveSearch
                  ? "Try another title, author or ISBN."
                  : "Run `manage.py seed_demo_library` or add a first book to open the bookstore."}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 lg:gap-8">
              {catalogue.rows.map((book) => {
                const percent = availability(book);
                return (
                  <article
                    key={book.id}
                    className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm transition-all duration-300 hover:-translate-y-1 hover:shadow-xl hover:shadow-indigo-950/10 dark:border-slate-800 dark:bg-slate-900 dark:hover:shadow-black/40"
                  >
                    <div className="relative aspect-[3/4] overflow-hidden bg-slate-100 dark:bg-slate-800">
                      <BookCover
                        title={book.title}
                        author={book.author}
                        isbn={book.isbn}
                        className="transition-transform duration-500 group-hover:scale-[1.03]"
                      />
                      {book.available === 0 ? (
                        <span className="absolute left-3 top-3 rounded-full bg-rose-500 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-white shadow-md">
                          Out of stock
                        </span>
                      ) : book.available <= 1 ? (
                        <span className="absolute left-3 top-3 rounded-full bg-amber-400 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-950 shadow-md">
                          Last copy
                        </span>
                      ) : null}
                      {book.year && (
                        <span className="absolute right-3 top-3 rounded-full bg-white/90 px-2 py-1 text-[10px] font-semibold text-slate-700 shadow-sm backdrop-blur dark:bg-slate-950/80 dark:text-slate-200">
                          {book.year}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-1 flex-col p-4">
                      <h3 className="line-clamp-2 font-serif text-lg font-bold leading-snug text-slate-800 dark:text-slate-100" title={book.title}>
                        {book.title}
                      </h3>
                      <p className="mt-1 line-clamp-1 text-sm text-slate-500 dark:text-slate-400">{book.author}</p>

                      <div className="mt-4">
                        <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
                          <span>{book.available > 0 ? `${book.available} of ${book.copies} available` : "Unavailable"}</span>
                          <span className="font-semibold text-indigo-600 dark:text-indigo-300">{percent}%</span>
                        </div>
                        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className={cn("h-full rounded-full transition-all duration-500", book.available === 0 ? "bg-slate-300 dark:bg-slate-600" : "bg-indigo-500")}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      </div>

                      <div className="mt-4 flex items-center gap-1 pt-1">
                        <Button
                          size="sm"
                          className="h-9 flex-1 rounded-xl bg-indigo-600 text-white shadow-sm shadow-indigo-600/20 hover:bg-indigo-700 dark:bg-indigo-500 dark:text-white dark:hover:bg-indigo-400"
                          disabled={book.available === 0 || busy === book.id}
                          onClick={() => void act(book.id, `/api/library/books/${book.id}/borrow`, `You borrowed "${book.title}".`)}
                        >
                          {busy === book.id ? "Borrowing..." : book.available === 0 ? "Unavailable" : "Borrow"}
                        </Button>
                        {book.document && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Preview the file of ${book.title}`}
                            title="Preview"
                            className="size-9 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                            onClick={() => setPreview(previewableFromSummary(book.document!))}
                          >
                            <Eye className="size-4" />
                          </Button>
                        )}
                        {isAdmin && (
                          <>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Edit ${book.title}`}
                              title="Edit"
                              className="size-9 rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                              onClick={() => setEditing(book)}
                            >
                              <Pencil className="size-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Delete ${book.title}`}
                              title="Delete"
                              className="size-9 rounded-xl text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                              onClick={() => setToDelete(book)}
                            >
                              <Trash2 className="size-4" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          <TablePagination
            page={catalogue.page}
            count={catalogue.count}
            perPage={catalogue.perPage}
            onPageChange={catalogue.setPage}
          />
        </>
      ) : loansLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }, (_, index) => (
            <div key={index} className="flex animate-pulse gap-4 rounded-2xl border border-slate-200/70 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="aspect-[3/4] w-20 shrink-0 rounded-lg bg-slate-200 dark:bg-slate-800" />
              <div className="flex-1 space-y-2">
                <div className="h-4 w-2/3 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-3 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-7 w-24 rounded-lg bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      ) : loansError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-6 py-10 text-center text-sm text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
          {loansError}
        </div>
      ) : loans.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/60 px-6 py-16 text-center dark:border-slate-700 dark:bg-slate-900/40">
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-300">
            <BookOpen className="size-6" />
          </div>
          <p className="font-serif text-xl font-semibold text-slate-800 dark:text-slate-100">No book out right now.</p>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Borrow one from the catalogue and it will appear here.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {loans.map((loan) => (
            <article
              key={loan.id}
              className="flex gap-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm transition-all hover:shadow-lg dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="aspect-[3/4] w-20 shrink-0 overflow-hidden rounded-lg shadow-md">
                <BookCover title={loan.book_title} author={loan.book_author} isbn={loan.book_isbn} compact />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 font-serif text-lg font-bold leading-snug text-slate-800 dark:text-slate-100">{loan.book_title}</h3>
                <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{loan.book_author}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs font-medium">
                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                    Borrowed {date(loan.borrowed_at)}
                  </span>
                  <span
                    className={cn(
                      "rounded-full px-2.5 py-1",
                      loan.is_overdue
                        ? "bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-300"
                        : "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
                    )}
                  >
                    Due {date(loan.due_at)}
                    {loan.is_overdue ? " · Overdue" : ""}
                  </span>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-3 h-8 rounded-lg"
                  disabled={busy === loan.id}
                  onClick={() => void act(loan.id, `/api/library/loans/${loan.id}/return`, `"${loan.book_title}" returned.`)}
                >
                  {busy === loan.id ? "Returning..." : "Return book"}
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {editing && (
        <BookForm
          book={editing === "new" ? null : editing}
          submit={(payload) => submitBook(editing === "new" ? null : editing, payload)}
          onClose={() => setEditing(null)}
        />
      )}
      <DocumentPreviewDialog document={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete this book?"
        description={`"${toDelete?.title ?? ""}" and its file will be removed. This cannot be undone.`}
        onConfirm={() => void confirmDelete()}
        pending={deleting}
      />
    </div>
  );
}
