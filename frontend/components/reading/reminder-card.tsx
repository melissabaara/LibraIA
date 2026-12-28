import { BookOpen, CalendarClock } from "lucide-react";
import type { ReactNode } from "react";

import { BookCover } from "@/components/library/book-cover";
import { cn } from "@/lib/utils";

export type ReminderItem = {
  id: string;
  title: string;
  note: string;
  remind_at: string;
  book: string | null;
  book_title: string | null;
  created_at?: string;
  updated_at?: string;
};

function formatReminderDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/**
 * A reading reminder as a card (chat, reminders page...). Pure props, no
 * fetching. Pass `now` to show the Past / Upcoming badge without reading the
 * clock during render.
 */
export function ReminderCard({
  reminder,
  now,
  actions,
  className,
}: {
  reminder: ReminderItem;
  now?: number;
  actions?: ReactNode;
  className?: string;
}) {
  const timestamp = new Date(reminder.remind_at).getTime();
  const past = now !== undefined && Number.isFinite(timestamp) && timestamp < now;

  return (
    <article
      aria-label={reminder.title}
      className={cn(
        "flex gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900",
        past && "opacity-80",
        className,
      )}
    >
      <div className="aspect-[3/4] w-14 shrink-0 overflow-hidden rounded-lg bg-slate-100 shadow-sm dark:bg-slate-800">
        {reminder.book_title ? (
          <BookCover title={reminder.book_title} compact />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-indigo-100 via-white to-violet-100 text-indigo-500 dark:from-indigo-500/20 dark:via-slate-900 dark:to-violet-500/20 dark:text-indigo-300">
            <CalendarClock className="size-5" aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            {now !== undefined && (
              <span
                className={cn(
                  "mb-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide",
                  past
                    ? "bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                    : "bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300",
                )}
              >
                {past ? "Past" : "Upcoming"}
              </span>
            )}
            <h3
              className={cn(
                "line-clamp-2 font-serif text-base font-bold leading-snug text-slate-800 dark:text-slate-100",
                past && "text-slate-500 line-through decoration-slate-300 dark:text-slate-400",
              )}
            >
              {reminder.title}
            </h3>
          </div>
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
          <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
          {formatReminderDate(reminder.remind_at)}
        </p>
        {reminder.note && (
          <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{reminder.note}</p>
        )}
        {reminder.book_title && (
          <p className="mt-2 inline-flex max-w-full items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <BookOpen className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{reminder.book_title}</span>
          </p>
        )}
        {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </article>
  );
}
