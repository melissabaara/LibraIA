// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DocumentResults } from "./document-results";
import { ReminderResults } from "./reminder-results";
import { TaskResults } from "./task-results";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = {
  id: "t1",
  project: "p1",
  project_name: "Reading",
  title: "Write tests",
  description: "Cover the parsers",
  status: "DOING",
  due_date: "2026-12-30",
  completed_at: null,
  created_at: "2026-12-01T10:00:00Z",
  attachments: [],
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

let container: HTMLDivElement;
let root: Root;

function render(node: ReactElement) {
  act(() => root.render(node));
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("TaskResults", () => {
  it("renders task cards from the list_my_tasks envelope", () => {
    render(createElement(TaskResults, { raw: JSON.stringify({ type: "tasks", items: [task], total: 1 }) }));
    expect(container.querySelector('article[aria-label="Write tests"]')).not.toBeNull();
    expect(container.textContent).toContain("Reading");
    expect(container.textContent).toContain("In progress");
    expect(container.textContent).toContain("Cover the parsers");
  });

  it("shows an empty message, or the refusal error for a failed result", () => {
    render(createElement(TaskResults, { raw: JSON.stringify({ type: "tasks", items: [], total: 0 }) }));
    expect(container.textContent).toContain("No task matches.");

    render(createElement(TaskResults, { raw: JSON.stringify({ ok: false, code: "forbidden", error: "Not allowed." }) }));
    expect(container.textContent).toContain("Not allowed.");
  });
});

describe("ReminderResults", () => {
  it("renders reminder cards from the list_reminders envelope", () => {
    render(createElement(ReminderResults, { raw: JSON.stringify({ type: "reminders", items: [reminder], total: 1 }) }));
    expect(container.querySelector('article[aria-label="Evening reading"]')).not.toBeNull();
    expect(container.textContent).toContain("Chapter 3");
    expect(container.textContent).toContain("Fluent Python");
  });

  it("shows a readable message for a malformed result", () => {
    render(createElement(ReminderResults, { raw: "[] trailing" }));
    expect(container.textContent).toContain("The reminder list could not be read.");
  });
});

describe("DocumentResults", () => {
  it("renders cited passages from a RAG result", () => {
    const passages = [
      { reference: "Fluent Python, p. 12", document_id: "d1", text: "Iterators are lazy." },
    ];
    render(createElement(DocumentResults, { raw: JSON.stringify(passages) }));
    expect(container.querySelector('article[aria-label="Fluent Python, p. 12"]')).not.toBeNull();
    expect(container.textContent).toContain("Iterators are lazy.");
  });

  it("shows an empty message when no passage matches", () => {
    render(createElement(DocumentResults, { raw: "[]" }));
    expect(container.textContent).toContain("No passage matches.");
  });
});
