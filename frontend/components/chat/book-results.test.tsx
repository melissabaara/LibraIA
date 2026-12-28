// @vitest-environment jsdom
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BookResult, BookResults } from "./book-results";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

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

const booksEnvelope = JSON.stringify({ type: "books", items: [book], total: 1 });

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
  vi.unstubAllGlobals();
});

describe("BookResults", () => {
  it("renders book cards from the tool result without any extra fetch", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(BookResults, { raw: booksEnvelope }));

    const card = container.querySelector('article[aria-label="Fluent Python"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Luciano Ramalho");
    expect(card?.textContent).toContain("1 of 2 available");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("calls the same BFF borrow route as the library page when Borrow is clicked", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ id: "l1" }, 201));
    vi.stubGlobal("fetch", fetchMock);
    render(createElement(BookResults, { raw: booksEnvelope }));

    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Borrow");
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/library/books/b1/borrow");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
    expect(container.textContent).toContain("Borrowed");
  });

  it("disables Borrow when no copy is available", () => {
    const unavailable = { ...book, available: 0 };
    render(createElement(BookResults, { raw: JSON.stringify({ type: "books", items: [unavailable], total: 1 }) }));
    const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent === "Unavailable");
    expect(button).toBeDefined();
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows an empty message when nothing matches", () => {
    render(createElement(BookResults, { raw: JSON.stringify({ type: "books", items: [], total: 0 }) }));
    expect(container.textContent).toContain("No book matches.");
  });

  it("shows a readable fallback for malformed JSON and the refusal message for an error result", () => {
    render(createElement(BookResults, { raw: "{not json" }));
    expect(container.textContent).toContain("The search returned something unexpected.");

    render(createElement(BookResults, { raw: JSON.stringify({ ok: false, code: "forbidden", error: "Not allowed." }) }));
    expect(container.textContent).toContain("Not allowed.");
  });
});

describe("BookResult", () => {
  it("renders a single book from the get_book envelope", () => {
    render(createElement(BookResult, { raw: JSON.stringify({ type: "book", item: book }) }));
    expect(container.querySelector('article[aria-label="Fluent Python"]')).not.toBeNull();
  });

  it("shows a readable message when the details are malformed", () => {
    render(createElement(BookResult, { raw: "oops" }));
    expect(container.textContent).toContain("The book details could not be read.");
  });
});
