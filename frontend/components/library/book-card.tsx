import { Paperclip } from "lucide-react";

import { BookCover } from "@/components/library/book-cover";
import type { Book } from "@/components/library/book-types";
import { cn } from "@/lib/utils";

/**
 * One book as a card.
 *
 * "Chat-ready": pure props, no fetching, no router, no global state. Whatever
 * produces a `Book` (the catalogue, or later a tool result in the AI chat) can
 * render it as is. Actions are optional slots, so the same card works read-only.
 */
export function BookCard({ book, actions, className }: { book: Book; actions?: React.ReactNode; className?: string }) {
  return (
    <article
      className={cn(
        "flex gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900",
        className,
      )}
      aria-label={book.title}
    >
      <div className="aspect-[3/4] w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100 shadow-sm dark:bg-slate-800">
        <BookCover title={book.title} author={book.author} isbn={book.isbn} compact />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h3 className="line-clamp-2 font-serif text-base font-bold leading-snug text-slate-800 dark:text-slate-100">
          {book.title}
        </h3>
        <p className="text-muted-foreground">
          {book.author}
          {book.year ? ` · ${book.year}` : ""}
        </p>
        <p className={cn("text-xs font-medium", book.available === 0 ? "text-destructive" : "text-indigo-600 dark:text-indigo-300")}>
          {book.available} of {book.copies} available
        </p>
        {book.document && (
          <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <Paperclip className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">{book.document.filename}</span>
          </p>
        )}
        {actions && <div className="mt-1 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </article>
  );
}
