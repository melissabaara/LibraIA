import { describe, expect, it } from "vitest";

import {
  parseBook,
  parseBooks,
  parsePassages,
  parseReminders,
  parseTasks,
  parseToolError,
} from "@/lib/chat-parsers";

const book = {
  id: "b1",
  title: "Fluent Python",
  author: "Luciano Ramalho",
  isbn: "978-1491946008",
  year: 2022,
  copies: 2,
  available: 1,
  document: null,
};

const document = {
  id: "d1",
  title: "Notes",
  filename: "notes.pdf",
  content_type: "application/pdf",
  size: 1200,
  status: "READY",
};

const task = {
  id: "t1",
  project: "p1",
  project_name: "Reading",
  title: "Write tests",
  description: "pytest covers it",
  status: "DOING",
  due_date: "2026-12-30",
  completed_at: null,
  created_at: "2026-12-01T10:00:00Z",
  attachments: [document],
};

const reminder = {
  id: "r1",
  title: "Evening reading",
  note: "Chapter 3",
  remind_at: "2026-12-30T19:00:00Z",
  book: "b1",
  book_title: "Fluent Python",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("parseBooks", () => {
  it("parses the typed envelope returned by search_books", () => {
    const data = parseBooks(JSON.stringify({ type: "books", items: [book], total: 1 }));
    expect(data).toEqual({ type: "books", items: [book], total: 1 });
  });

  it("keeps an embedded document summary", () => {
    const withDocument = { ...book, document };
    const data = parseBooks(JSON.stringify({ type: "books", items: [withDocument], total: 1 }));
    expect(data?.items[0].document).toEqual(document);
  });

  it("returns an empty list when nothing matches", () => {
    expect(parseBooks(JSON.stringify({ type: "books", items: [], total: 0 }))).toEqual({
      type: "books",
      items: [],
      total: 0,
    });
  });

  it("returns null for malformed JSON, an empty string or an error object", () => {
    expect(parseBooks("{not json")).toBeNull();
    expect(parseBooks("")).toBeNull();
    expect(parseBooks(JSON.stringify({ ok: false, code: "forbidden", error: "Not allowed." }))).toBeNull();
    expect(parseBooks(JSON.stringify({ type: "tasks", items: [task], total: 1 }))).toBeNull();
  });

  it("drops invalid rows and still accepts a bare array", () => {
    const data = parseBooks(JSON.stringify([book, { id: "broken" }, { title: "no id" }]));
    expect(data?.items).toEqual([book]);
    expect(data?.total).toBe(1);
  });

  it("applies defaults for optional fields", () => {
    const data = parseBooks(JSON.stringify({ type: "books", items: [{ id: "b2", title: "Minimal" }], total: 1 }));
    expect(data?.items[0]).toMatchObject({
      id: "b2",
      title: "Minimal",
      author: "",
      isbn: "",
      year: null,
      copies: 1,
      available: 0,
      document: null,
    });
  });
});

describe("parseBook", () => {
  it("parses the get_book envelope or the bare book object", () => {
    expect(parseBook(JSON.stringify({ type: "book", item: book }))).toEqual({ type: "book", item: book });
    expect(parseBook(JSON.stringify(book))).toEqual({ type: "book", item: book });
  });

  it("returns null on a refusal or malformed payload", () => {
    expect(parseBook(JSON.stringify({ ok: false, code: "book_not_found", error: "Missing." }))).toBeNull();
    expect(parseBook("not-json")).toBeNull();
  });
});

describe("parseTasks", () => {
  it("parses the tasks envelope with attachments", () => {
    const data = parseTasks(JSON.stringify({ type: "tasks", items: [task], total: 1 }));
    expect(data).toEqual({ type: "tasks", items: [task], total: 1 });
  });

  it("fills missing optional fields defensively", () => {
    const data = parseTasks(
      JSON.stringify({ type: "tasks", items: [{ id: "t2", title: "Minimal", status: "NOPE" }], total: 1 }),
    );
    expect(data?.items[0]).toMatchObject({
      id: "t2",
      title: "Minimal",
      project: "",
      project_name: "",
      description: "",
      status: "TODO",
      due_date: null,
      attachments: [],
    });
  });

  it("returns null on an error object or malformed JSON", () => {
    expect(parseTasks(JSON.stringify({ ok: false, code: "invalid_status", error: "Nope" }))).toBeNull();
    expect(parseTasks("[] trailing")).toBeNull();
  });
});

describe("parseReminders", () => {
  it("parses the reminders envelope", () => {
    const data = parseReminders(JSON.stringify({ type: "reminders", items: [reminder], total: 1 }));
    expect(data).toEqual({ type: "reminders", items: [reminder], total: 1 });
  });

  it("drops a reminder without id or remind_at", () => {
    const data = parseReminders(
      JSON.stringify({ type: "reminders", items: [reminder, { id: "bad" }, { remind_at: "2026-01-01T00:00:00Z" }] }),
    );
    expect(data?.items).toEqual([reminder]);
  });

  it("returns null for an error object", () => {
    expect(parseReminders(JSON.stringify({ ok: false, code: "forbidden", error: "Nope" }))).toBeNull();
  });
});

describe("parsePassages", () => {
  it("parses a bare array of RAG passages", () => {
    const data = parsePassages(
      JSON.stringify([{ reference: "Fluent Python, p. 12", document_id: "d1", text: "Iterators are lazy." }]),
    );
    expect(data).toEqual({
      type: "documents",
      items: [{ reference: "Fluent Python, p. 12", document_id: "d1", text: "Iterators are lazy." }],
      total: 1,
    });
  });

  it("parses an envelope and maps title/snippet fallbacks", () => {
    const data = parsePassages(
      JSON.stringify({
        type: "passages",
        items: [{ title: "Notes", snippet: "A short excerpt", document_id: 42 }, { junk: true }],
        total: 2,
      }),
    );
    expect(data?.items).toEqual([{ reference: "Notes", document_id: "42", text: "A short excerpt" }]);
    expect(data?.total).toBe(2);
  });

  it("returns null for malformed JSON, a wrong type or an error object", () => {
    expect(parsePassages("oops")).toBeNull();
    expect(parsePassages(JSON.stringify({ type: "tasks", items: [] }))).toBeNull();
    expect(parsePassages(JSON.stringify({ ok: false, code: "x", error: "Refused." }))).toBeNull();
  });
});

describe("parseToolError", () => {
  it("reads a tool refusal", () => {
    expect(parseToolError(JSON.stringify({ ok: false, code: "no_copy_left", error: "No copy left." }))).toEqual({
      code: "no_copy_left",
      error: "No copy left.",
    });
  });

  it("reads a plain error object and ignores successful results", () => {
    expect(parseToolError(JSON.stringify({ error: "Something failed." }))).toEqual({
      code: "refused",
      error: "Something failed.",
    });
    expect(parseToolError(JSON.stringify({ type: "books", items: [] }))).toBeNull();
    expect(parseToolError("not json")).toBeNull();
  });
});
