import { CheckCircle2, Circle, CircleDot, Clock3 } from "lucide-react";

import { AttachmentList } from "@/components/attachment-list";
import { cn } from "@/lib/utils";
import type { DocumentSummary } from "@/lib/document-upload";

export type TaskStatus = "TODO" | "DOING" | "DONE";

export type TaskItem = {
  id: string;
  project?: string;
  project_name?: string;
  title: string;
  description?: string;
  status: TaskStatus;
  due_date: string | null;
  completed_at?: string | null;
  created_at?: string;
  attachments?: DocumentSummary[];
};

const STATUS_LABEL: Record<TaskStatus, string> = { TODO: "To do", DOING: "In progress", DONE: "Done" };

const STATUS_STYLE: Record<TaskStatus, string> = {
  TODO: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  DOING: "bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300",
  DONE: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
};

function formatDueDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function StatusIcon({ status }: { status: TaskStatus }) {
  if (status === "DONE") return <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />;
  if (status === "DOING") return <CircleDot className="size-4 shrink-0 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />;
  return <Circle className="size-4 shrink-0 text-slate-400" aria-hidden="true" />;
}

/**
 * Tasks as a compact list of cards. Pure props, no fetching: reused by the
 * tasks page, the chat renderers and any future container.
 */
export function TaskList({ tasks, className }: { tasks: TaskItem[]; className?: string }) {
  if (tasks.length === 0) return null;

  return (
    <div className={cn("flex flex-col gap-2", className)} aria-label="Tasks">
      {tasks.map((task) => {
        const due = formatDueDate(task.due_date);
        return (
          <article
            key={task.id}
            aria-label={task.title}
            className="flex gap-3 rounded-2xl border border-slate-200/80 bg-white p-3 text-sm shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="mt-0.5">
              <StatusIcon status={task.status} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                <h3
                  className={cn(
                    "min-w-0 font-serif text-base font-bold leading-snug text-slate-800 dark:text-slate-100",
                    task.status === "DONE" && "text-slate-500 line-through decoration-slate-300 dark:text-slate-400",
                  )}
                >
                  {task.title}
                </h3>
                <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide", STATUS_STYLE[task.status])}>
                  {STATUS_LABEL[task.status]}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                {task.project_name && <span className="font-medium">{task.project_name}</span>}
                {due && (
                  <span className="inline-flex items-center gap-1">
                    <Clock3 className="size-3" aria-hidden="true" />
                    Due {due}
                  </span>
                )}
              </div>
              {task.description && (
                <p className="mt-1.5 line-clamp-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{task.description}</p>
              )}
              {task.attachments && task.attachments.length > 0 && (
                <div className="mt-2">
                  <AttachmentList compact documents={task.attachments} />
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
