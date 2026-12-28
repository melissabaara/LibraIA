import { z } from "zod";

/**
 * Defensive parsers for MCP tool results rendered in the chat.
 *
 * A tool result is a string produced by the model's tool call: it may be empty,
 * malformed, an error object, or an older shape. Every parser returns `null`
 * when the result is not the expected contract, so a renderer can show a
 * readable message instead of crashing or rendering blank cards.
 */

export type ToolError = { code: string; error: string };

function parseJson(raw: string): unknown {
  if (typeof raw !== "string" || raw.trim() === "") return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseList<T>(
  raw: string,
  type: string | string[],
  itemSchema: z.ZodType<T>,
): { items: T[]; total: number } | null {
  const value = parseJson(raw);
  if (value === undefined) return null;

  const allowed = Array.isArray(type) ? type : [type];
  let rawItems: unknown[];
  let total: number | undefined;

  if (Array.isArray(value)) {
    // Older tools returned a bare array: keep accepting it defensively.
    rawItems = value;
  } else {
    const record = asRecord(value);
    if (
      !record ||
      typeof record.type !== "string" ||
      !allowed.includes(record.type) ||
      !Array.isArray(record.items)
    ) {
      return null;
    }
    rawItems = record.items;
    if (typeof record.total === "number" && Number.isFinite(record.total)) total = record.total;
  }

  const items: T[] = [];
  for (const item of rawItems) {
    const parsed = itemSchema.safeParse(item);
    if (parsed.success) items.push(parsed.data);
  }
  return { items, total: total ?? items.length };
}

const DocumentSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().default(""),
  filename: z.string().default(""),
  content_type: z.string().default(""),
  size: z.number().nonnegative().default(0),
  status: z.enum(["PENDING", "READY", "FAILED"]).optional(),
});

export type ParsedDocument = z.infer<typeof DocumentSummarySchema>;

export const BookSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  author: z.string().default(""),
  isbn: z.string().nullish().transform((value) => value ?? ""),
  year: z.number().int().nullish().transform((value) => value ?? null),
  copies: z.number().int().nonnegative().default(1),
  available: z.number().int().nonnegative().default(0),
  document: DocumentSummarySchema.nullish().transform((value) => value ?? null),
});

export type ParsedBook = z.infer<typeof BookSchema>;
export type ParsedBookList = { type: "books"; items: ParsedBook[]; total: number };
export type ParsedBookResult = { type: "book"; item: ParsedBook };

/** `search_books` result: `{"type":"books","items":[...],"total":N}` (or a bare array). */
export function parseBooks(raw: string): ParsedBookList | null {
  const list = parseList(raw, "books", BookSchema);
  return list ? { type: "books", ...list } : null;
}

/** `get_book` result: `{"type":"book","item":{...}}` (or the book object itself). */
export function parseBook(raw: string): ParsedBookResult | null {
  const record = asRecord(parseJson(raw));
  if (!record) return null;

  if (record.type === "book") {
    const parsed = BookSchema.safeParse(record.item);
    return parsed.success ? { type: "book", item: parsed.data } : null;
  }

  const parsed = BookSchema.safeParse(record);
  return parsed.success ? { type: "book", item: parsed.data } : null;
}

export const TaskSchema = z.object({
  id: z.string().min(1),
  project: z.string().nullish().transform((value) => value ?? ""),
  project_name: z.string().nullish().transform((value) => value ?? ""),
  title: z.string().default(""),
  description: z.string().nullish().transform((value) => value ?? ""),
  status: z.enum(["TODO", "DOING", "DONE"]).catch("TODO"),
  due_date: z.string().nullish().transform((value) => value ?? null),
  completed_at: z.string().nullish().transform((value) => value ?? null),
  created_at: z.string().nullish().transform((value) => value ?? ""),
  attachments: z.array(DocumentSummarySchema).nullish().transform((value) => value ?? []),
});

export type ParsedTask = z.infer<typeof TaskSchema>;
export type ParsedTaskList = { type: "tasks"; items: ParsedTask[]; total: number };

/** `list_my_tasks` result: `{"type":"tasks","items":[...],"total":N}` (or a bare array). */
export function parseTasks(raw: string): ParsedTaskList | null {
  const list = parseList(raw, "tasks", TaskSchema);
  return list ? { type: "tasks", ...list } : null;
}

export const ReminderSchema = z.object({
  id: z.string().min(1),
  title: z.string().default(""),
  note: z.string().nullish().transform((value) => value ?? ""),
  remind_at: z.string().min(1),
  book: z.string().nullish().transform((value) => value ?? null),
  book_title: z.string().nullish().transform((value) => value ?? null),
  created_at: z.string().nullish().transform((value) => value ?? ""),
  updated_at: z.string().nullish().transform((value) => value ?? ""),
});

export type ParsedReminder = z.infer<typeof ReminderSchema>;
export type ParsedReminderList = { type: "reminders"; items: ParsedReminder[]; total: number };

/** `list_reminders` result: `{"type":"reminders","items":[...],"total":N}` (or a bare array). */
export function parseReminders(raw: string): ParsedReminderList | null {
  const list = parseList(raw, "reminders", ReminderSchema);
  return list ? { type: "reminders", ...list } : null;
}

const PassageSchema = z.object({
  reference: z.string().nullish(),
  document_id: z.union([z.string(), z.number()]).nullish(),
  text: z.string().nullish(),
  snippet: z.string().nullish(),
  title: z.string().nullish(),
});

export type ParsedPassage = { reference: string; document_id: string | null; text: string };
export type ParsedPassageList = { type: "documents"; items: ParsedPassage[]; total: number };

function parsePassage(item: unknown): ParsedPassage | null {
  const parsed = PassageSchema.safeParse(item);
  if (!parsed.success) return null;
  const value = parsed.data;
  const hasContent = Boolean(value.reference || value.text || value.snippet);
  if (!hasContent) return null;
  return {
    reference: (value.reference ?? value.title ?? "").trim() || "Document",
    document_id: value.document_id == null ? null : String(value.document_id),
    text: (value.text ?? value.snippet ?? "").trim(),
  };
}

/**
 * RAG tool result (`search_documents`): a list of passages, either a bare array
 * (`[{reference, document_id, text}]`) or an envelope with `items` (and a
 * `documents` / `passages` / `chunks` / `rag` type).
 */
export function parsePassages(raw: string): ParsedPassageList | null {
  const value = parseJson(raw);
  if (value === undefined) return null;

  let rawItems: unknown[];
  let total: number | undefined;

  if (Array.isArray(value)) {
    rawItems = value;
  } else {
    const record = asRecord(value);
    if (!record || !Array.isArray(record.items)) return null;
    const type = typeof record.type === "string" ? record.type : "";
    if (type && !["documents", "passages", "chunks", "rag"].includes(type)) return null;
    rawItems = record.items;
    if (typeof record.total === "number" && Number.isFinite(record.total)) total = record.total;
  }

  const items: ParsedPassage[] = [];
  for (const item of rawItems) {
    const passage = parsePassage(item);
    if (passage) items.push(passage);
  }
  return { type: "documents", items, total: total ?? items.length };
}

/** A tool refusal (`{"ok":false,"code":"...","error":"..."}`), or an API-style `{"error":"..."}`. */
export function parseToolError(raw: string): ToolError | null {
  const record = asRecord(parseJson(raw));
  if (!record) return null;
  const hasError = typeof record.error === "string" && record.error.trim().length > 0;
  const isFailure = record.ok === false || (record.ok === undefined && hasError);
  if (!isFailure || !hasError) return null;

  const code = typeof record.code === "string" && record.code ? record.code : "refused";
  return { code, error: (record.error as string).trim() };
}
