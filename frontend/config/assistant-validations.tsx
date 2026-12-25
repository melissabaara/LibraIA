"use client";

import type { ReactNode } from "react";

import type {
  AssistantValidationsConfig,
  ValidationAction,
  ValidationDescriptor,
  ValidationField,
} from "@/features/assistant";
import { apiJson } from "@/lib/api-fetch";

/**
 * Human-in-the-loop descriptions for THIS app's write tools.
 *
 * Every existing entity is loaded from the database through the BFF (same
 * session and permissions as the pages), never from the model's text. Creation
 * tools show the proposed arguments and let the user fix them in the edit form.
 */

type Book = {
  id: string;
  title: string;
  author: string;
  isbn: string;
  year: number | null;
  copies: number;
  available: number;
};

type Loan = {
  id: string;
  book_title: string;
  book_author: string;
  borrowed_at: string;
  due_at: string;
  returned_at: string | null;
  is_overdue: boolean;
};

type Project = { id: string; name: string };

type Task = {
  id: string;
  project: string;
  project_name: string;
  title: string;
  description: string;
  status: string;
  due_date: string | null;
};

type Reminder = {
  id: string;
  title: string;
  note: string;
  remind_at: string;
  book: string | null;
  book_title: string | null;
};

const EMPTY = "—";
const STATUS_OPTIONS = [
  { value: "TODO", label: "To do" },
  { value: "DOING", label: "Doing" },
  { value: "DONE", label: "Done" },
];
const STATUS_LABELS: Record<string, string> = Object.fromEntries(STATUS_OPTIONS.map((o) => [o.value, o.label]));

function text(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (value == null) return fallback;
  return String(value);
}

function requiredId(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !value.trim()) throw new Error(`This action is missing “${key}”.`);
  return value.trim();
}

async function load<T>(url: string, signal: AbortSignal, fallback: string): Promise<T> {
  const result = await apiJson<T>(url, { signal, fallback });
  if (!result.ok) {
    if (result.silent) throw new Error("Your session expired. Sign in again.");
    throw new Error(result.message);
  }
  return result.data;
}

async function loadOptional<T>(url: string, signal: AbortSignal, fallback: string): Promise<T | null> {
  try {
    return await load<T>(url, signal, fallback);
  } catch (reason) {
    if (reason instanceof DOMException && reason.name === "AbortError") throw reason;
    return null;
  }
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** ISO timestamp or naive `YYYY-MM-DDTHH:MM` -> value accepted by `<input type="datetime-local">`. */
function toLocalDateTime(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const raw = value.trim();
  const naive = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(raw);
  if (naive && !/(Z|[+-]\d{2}:?\d{2})$/i.test(raw)) return naive[1];
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return naive ? naive[1] : "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatDateValue(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const raw = value.trim();
  const onlyDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (onlyDate) {
    const date = new Date(Number(onlyDate[1]), Number(onlyDate[2]) - 1, Number(onlyDate[3]));
    return date.toLocaleDateString(undefined, { dateStyle: "medium" });
  }
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toLocaleDateString(undefined, { dateStyle: "medium" });
}

function formatDateTimeValue(value: unknown): string {
  const local = toLocalDateTime(value);
  if (!local) return "";
  const [datePart, timePart] = local.split("T");
  return `${formatDateValue(datePart)} ${timePart}`;
}

function formatTimestamp(value: unknown): string {
  if (typeof value !== "string" || !value) return EMPTY;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function orEmpty(value: string): string {
  return value || EMPTY;
}

function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}

function requireText(values: Record<string, string>, key: string, label: string): string | null {
  return values[key]?.trim() ? null : `${label} is required.`;
}

function integerAtLeast(
  values: Record<string, string>,
  key: string,
  label: string,
  min: number,
): string | null {
  const raw = values[key]?.trim() ?? "";
  const parsed = Number(raw);
  return /^\d+$/.test(raw) && Number.isSafeInteger(parsed) && parsed >= min
    ? null
    : `${label} must be a whole number of at least ${min}.`;
}

function validDate(values: Record<string, string>, key: string, label: string): string | null {
  const raw = values[key]?.trim() ?? "";
  if (!raw) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return `${label} must be a date (YYYY-MM-DD).`;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? null
    : `${label} is not a valid date.`;
}

function validDateTime(values: Record<string, string>, key: string, label: string): string | null {
  const raw = values[key]?.trim() ?? "";
  if (!raw) return `${label} is required.`;
  return Number.isNaN(new Date(raw).getTime()) ? `${label} is not a valid date and time.` : null;
}

function Details({ rows }: { rows: Array<{ label: string; value: ReactNode }> }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {rows.map((row) => (
        <div key={row.label} className="contents">
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

async function describeBorrow(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const bookId = requiredId(action.args, "book_id");
  const book = await load<Book>(
    `/api/library/books/${encodeURIComponent(bookId)}`,
    signal,
    "Could not load the book.",
  );
  return {
    title: `Borrow “${book.title}”?`,
    summary: `Borrow “${book.title}”`,
    details: (
      <Details
        rows={[
          { label: "Book", value: book.title },
          { label: "Author", value: book.author },
          {
            label: "Availability",
            value: book.available > 0 ? `${book.available} of ${book.copies} available` : "No copy available",
          },
          { label: "Due date", value: "In 14 days" },
        ]}
      />
    ),
  };
}

async function describeReturn(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const loanId = requiredId(action.args, "loan_id");
  const loan = await load<Loan>(
    `/api/library/loans/${encodeURIComponent(loanId)}`,
    signal,
    "Could not load the loan.",
  );
  return {
    title: `Return “${loan.book_title}”?`,
    summary: `Return “${loan.book_title}”`,
    details: (
      <Details
        rows={[
          { label: "Book", value: loan.book_title },
          { label: "Author", value: loan.book_author },
          { label: "Borrowed", value: formatTimestamp(loan.borrowed_at) },
          { label: "Due", value: `${formatTimestamp(loan.due_at)}${loan.is_overdue ? " (overdue)" : ""}` },
        ]}
      />
    ),
  };
}

function describeCreateBook(action: ValidationAction): ValidationDescriptor {
  const args = action.args;
  const title = text(args.title).trim();
  const author = text(args.author).trim();
  const displayTitle = title || "Untitled book";
  const fields: ValidationField[] = [
    { name: "title", label: "Title", type: "text", required: true },
    { name: "author", label: "Author", type: "text", required: true },
    { name: "isbn", label: "ISBN", type: "text" },
    { name: "year", label: "Year", type: "number", min: 0 },
    { name: "copies", label: "Copies", type: "number", required: true, min: 1 },
  ];
  return {
    title: "Add this book to the catalogue?",
    summary: `Add “${displayTitle}”`,
    details: (
      <Details
        rows={[
          { label: "Title", value: displayTitle },
          { label: "Author", value: orEmpty(author) },
          { label: "ISBN", value: orEmpty(text(args.isbn).trim()) },
          { label: "Year", value: args.year != null ? text(args.year) : EMPTY },
          { label: "Copies", value: args.copies != null ? text(args.copies) : "1" },
        ]}
      />
    ),
    edit: {
      fields,
      initialValues: {
        title: text(args.title),
        author: text(args.author),
        isbn: text(args.isbn),
        year: args.year != null ? text(args.year) : "",
        copies: args.copies != null ? text(args.copies) : "1",
      },
      validate: (values) =>
        requireText(values, "title", "A title") ??
        requireText(values, "author", "An author") ??
        (values.year?.trim() ? integerAtLeast(values, "year", "The year", 0) : null) ??
        integerAtLeast(values, "copies", "Copies", 1),
      toArgs: (values) => {
        const year = values.year?.trim();
        return {
          title: values.title.trim(),
          author: values.author.trim(),
          isbn: values.isbn?.trim() ?? "",
          copies: Number(values.copies),
          ...(year ? { year: Number(year) } : {}),
        };
      },
      summarize: (args) => `Add “${text(args.title) || "a book"}”`,
    },
  };
}

async function describeDeleteBook(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const bookId = requiredId(action.args, "book_id");
  const book = await load<Book>(
    `/api/library/books/${encodeURIComponent(bookId)}`,
    signal,
    "Could not load the book.",
  );
  return {
    title: `Delete “${book.title}”?`,
    summary: `Delete “${book.title}”`,
    destructive: true,
    details: (
      <p>
        “{book.title}” by {book.author} will be removed from the catalogue. This cannot be undone.
      </p>
    ),
  };
}

async function describeCreateTask(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const args = action.args;
  const projectId = requiredId(args, "project_id");
  const project = await load<Project>(
    `/api/tasks/projects/${encodeURIComponent(projectId)}`,
    signal,
    "Could not load the project.",
  );
  const title = text(args.title).trim() || "Untitled task";
  const description = text(args.description).trim();
  const dueDate = text(args.due_date).trim();
  return {
    title: "Add this task?",
    summary: `Add task “${title}” to ${project.name}`,
    details: (
      <Details
        rows={[
          { label: "Project", value: project.name },
          { label: "Title", value: title },
          { label: "Description", value: orEmpty(description) },
          { label: "Due date", value: orEmpty(formatDateValue(dueDate)) },
        ]}
      />
    ),
    edit: {
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "description", label: "Description", type: "textarea" },
        { name: "due_date", label: "Due date", type: "date" },
      ],
      initialValues: { title: text(args.title), description: text(args.description), due_date: dueDate },
      validate: (values) => requireText(values, "title", "A title") ?? validDate(values, "due_date", "The due date"),
      toArgs: (values) => ({
        project_id: projectId,
        title: values.title.trim(),
        description: values.description?.trim() ?? "",
        due_date: values.due_date?.trim() ?? "",
      }),
      summarize: (args) => `Add task “${text(args.title) || "untitled"}” to ${project.name}`,
    },
  };
}

async function describeUpdateTask(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const args = action.args;
  const taskId = requiredId(args, "task_id");
  const task = await load<Task>(
    `/api/tasks/items/${encodeURIComponent(taskId)}`,
    signal,
    "Could not load the task.",
  );
  const proposedTitle = typeof args.title === "string" && args.title.trim() ? args.title.trim() : task.title;
  const changes: string[] = [];
  if (typeof args.title === "string" && args.title.trim() !== task.title) changes.push(`title → “${args.title.trim()}”`);
  if (typeof args.description === "string" && args.description !== task.description) changes.push("description");
  if (typeof args.status === "string" && args.status !== task.status) changes.push(`status → ${statusLabel(args.status)}`);
  if (typeof args.due_date === "string") {
    const next = args.due_date.trim() ? formatDateValue(args.due_date) : "none";
    const current = task.due_date ? formatDateValue(task.due_date) : "none";
    if (next !== current) changes.push(`due date → ${next}`);
  }
  if (typeof args.project_id === "string") changes.push("project");
  const rows: Array<{ label: string; value: ReactNode }> = [
    { label: "Task", value: task.title },
    { label: "Project", value: task.project_name },
    { label: "Status", value: statusLabel(task.status) },
    { label: "Due date", value: task.due_date ? formatDateValue(task.due_date) : "No due date" },
  ];
  if (changes.length > 0) rows.push({ label: "Changes", value: changes.join(", ") });
  return {
    title: "Update this task?",
    summary: `Update task “${proposedTitle}”`,
    details: <Details rows={rows} />,
    edit: {
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "description", label: "Description", type: "textarea" },
        { name: "status", label: "Status", type: "select", required: true, options: STATUS_OPTIONS },
        { name: "due_date", label: "Due date", type: "date" },
      ],
      initialValues: {
        title: typeof args.title === "string" ? args.title : task.title,
        description: typeof args.description === "string" ? args.description : task.description,
        status: typeof args.status === "string" ? args.status : task.status,
        due_date: typeof args.due_date === "string" ? args.due_date : (task.due_date ?? ""),
      },
      validate: (values) =>
        requireText(values, "title", "A title") ??
        (STATUS_OPTIONS.some((option) => option.value === values.status) ? null : "Choose a status.") ??
        validDate(values, "due_date", "The due date"),
      toArgs: (values) => ({
        ...action.args,
        task_id: task.id,
        title: values.title.trim(),
        description: values.description ?? "",
        status: values.status,
        due_date: values.due_date?.trim() ?? "",
      }),
      summarize: (args) => `Update task “${text(args.title) || task.title}”`,
    },
  };
}

async function describeDeleteTask(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const taskId = requiredId(action.args, "task_id");
  const task = await load<Task>(
    `/api/tasks/items/${encodeURIComponent(taskId)}`,
    signal,
    "Could not load the task.",
  );
  return {
    title: `Delete task “${task.title}”?`,
    summary: `Delete task “${task.title}”`,
    destructive: true,
    details: (
      <p>
        “{task.title}” (project: {task.project_name}) will be deleted. This cannot be undone.
      </p>
    ),
  };
}

async function describeCreateReminder(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const args = action.args;
  const title = text(args.title).trim() || "Untitled reminder";
  const remindAt = text(args.remind_at).trim();
  const note = text(args.note);
  const bookId = typeof args.book_id === "string" ? args.book_id.trim() : "";
  const book = bookId
    ? await loadOptional<Book>(
        `/api/library/books/${encodeURIComponent(bookId)}`,
        signal,
        "Could not load the book.",
      )
    : null;
  const bookLabel = book ? book.title : bookId ? "Book not found" : EMPTY;
  return {
    title: "Create this reminder?",
    summary: `Create reminder “${title}”`,
    details: (
      <Details
        rows={[
          { label: "Title", value: title },
          { label: "When", value: orEmpty(formatDateTimeValue(remindAt)) },
          { label: "Note", value: orEmpty(note.trim()) },
          { label: "Book", value: bookLabel },
        ]}
      />
    ),
    edit: {
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "remind_at", label: "Date and time", type: "datetime-local", required: true },
        { name: "note", label: "Note", type: "textarea" },
      ],
      initialValues: { title: text(args.title), remind_at: toLocalDateTime(remindAt), note },
      validate: (values) =>
        requireText(values, "title", "A title") ?? validDateTime(values, "remind_at", "The date and time"),
      toArgs: (values) => ({
        ...action.args,
        title: values.title.trim(),
        remind_at: values.remind_at.trim(),
        note: values.note?.trim() ?? "",
      }),
      summarize: (args) => `Create reminder “${text(args.title) || "untitled"}”`,
    },
  };
}

async function describeUpdateReminder(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const args = action.args;
  const reminderId = requiredId(args, "reminder_id");
  const reminder = await load<Reminder>(
    `/api/reading/reminders/${encodeURIComponent(reminderId)}`,
    signal,
    "Could not load the reminder.",
  );
  const proposedTitle = typeof args.title === "string" && args.title.trim() ? args.title.trim() : reminder.title;
  const changes: string[] = [];
  if (typeof args.title === "string" && args.title.trim() !== reminder.title) changes.push(`title → “${args.title.trim()}”`);
  if (typeof args.note === "string" && args.note !== reminder.note) changes.push("note");
  if (typeof args.remind_at === "string" && toLocalDateTime(args.remind_at) !== toLocalDateTime(reminder.remind_at)) {
    changes.push(`when → ${formatDateTimeValue(args.remind_at)}`);
  }
  if (typeof args.book_id === "string") changes.push(args.book_id.trim() ? "book" : "no book");
  const rows: Array<{ label: string; value: ReactNode }> = [
    { label: "Reminder", value: reminder.title },
    { label: "When", value: formatTimestamp(reminder.remind_at) },
    { label: "Note", value: orEmpty(reminder.note.trim()) },
    { label: "Book", value: reminder.book_title ?? EMPTY },
  ];
  if (changes.length > 0) rows.push({ label: "Changes", value: changes.join(", ") });
  return {
    title: "Update this reminder?",
    summary: `Update reminder “${proposedTitle}”`,
    details: <Details rows={rows} />,
    edit: {
      fields: [
        { name: "title", label: "Title", type: "text", required: true },
        { name: "note", label: "Note", type: "textarea" },
        { name: "remind_at", label: "Date and time", type: "datetime-local", required: true },
      ],
      initialValues: {
        title: typeof args.title === "string" ? args.title : reminder.title,
        note: typeof args.note === "string" ? args.note : reminder.note,
        remind_at:
          typeof args.remind_at === "string" ? toLocalDateTime(args.remind_at) : toLocalDateTime(reminder.remind_at),
      },
      validate: (values) =>
        requireText(values, "title", "A title") ?? validDateTime(values, "remind_at", "The date and time"),
      toArgs: (values) => ({
        ...action.args,
        reminder_id: reminder.id,
        title: values.title.trim(),
        note: values.note?.trim() ?? "",
        remind_at: values.remind_at.trim(),
      }),
      summarize: (args) => `Update reminder “${text(args.title) || reminder.title}”`,
    },
  };
}

async function describeDeleteReminder(action: ValidationAction, signal: AbortSignal): Promise<ValidationDescriptor> {
  const reminderId = requiredId(action.args, "reminder_id");
  const reminder = await load<Reminder>(
    `/api/reading/reminders/${encodeURIComponent(reminderId)}`,
    signal,
    "Could not load the reminder.",
  );
  return {
    title: `Delete reminder “${reminder.title}”?`,
    summary: `Delete reminder “${reminder.title}”`,
    destructive: true,
    details: (
      <div className="flex flex-col gap-2">
        <p>
          Reminder scheduled for {formatTimestamp(reminder.remind_at)} will be deleted. This cannot be undone.
        </p>
        {reminder.note.trim() && <p className="text-muted-foreground">Note: {reminder.note}</p>}
      </div>
    ),
  };
}

export const assistantValidations: AssistantValidationsConfig = {
  async describe(action, signal) {
    switch (action.name) {
      case "borrow_book":
        return describeBorrow(action, signal);
      case "return_book":
        return describeReturn(action, signal);
      case "create_book":
        return describeCreateBook(action);
      case "delete_book":
        return describeDeleteBook(action, signal);
      case "create_task":
        return describeCreateTask(action, signal);
      case "update_task":
        return describeUpdateTask(action, signal);
      case "delete_task":
        return describeDeleteTask(action, signal);
      case "create_reminder":
        return describeCreateReminder(action, signal);
      case "update_reminder":
        return describeUpdateReminder(action, signal);
      case "delete_reminder":
        return describeDeleteReminder(action, signal);
      default:
        throw new Error(`No confirmation form is configured for “${action.name}”.`);
    }
  },
};
