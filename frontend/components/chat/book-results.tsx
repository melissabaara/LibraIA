"use client";

import { Eye } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { DocumentPreviewDialog } from "@/components/document-preview";
import { BookCard } from "@/components/library/book-card";
import type { Book } from "@/components/library/book-types";
import { Button } from "@/components/ui/button";
import { apiJson } from "@/lib/api-fetch";
import { parseBook, parseBooks, type ParsedBook } from "@/lib/chat-parsers";
import { previewableFromSummary, type PreviewableDocument } from "@/lib/document-preview";

import { ToolNotice, UnexpectedToolResult } from "./tool-notice";

/**
 * Actions on a book card in the chat. "Borrow" calls the SAME BFF route as the
 * library page (no chat message, no extra fetch to fill the card's data).
 */
function BookActions({ book }: { book: ParsedBook }) {
  const [preview, setPreview] = useState<PreviewableDocument | null>(null);
  const [borrowing, setBorrowing] = useState(false);
  const [borrowed, setBorrowed] = useState(false);

  async function borrow() {
    if (borrowing || borrowed || book.available === 0) return;
    setBorrowing(true);
    const result = await apiJson(`/api/library/books/${encodeURIComponent(book.id)}/borrow`, {
      method: "POST",
      fallback: "The action failed.",
    });
    setBorrowing(false);
    if (result.ok) {
      setBorrowed(true);
      toast.success(`You borrowed "${book.title}".`);
    } else if (!result.silent) {
      toast.error(result.message);
    }
  }

  const document = book.document;
  return (
    <>
      <Button
        type="button"
        size="sm"
        className="h-7 rounded-lg px-2.5 text-xs"
        disabled={book.available === 0 || borrowing || borrowed}
        onClick={() => void borrow()}
      >
        {borrowed ? "Borrowed" : borrowing ? "Borrowing..." : book.available === 0 ? "Unavailable" : "Borrow"}
      </Button>
      {document && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7 rounded-lg px-2.5 text-xs"
          onClick={() => setPreview(previewableFromSummary(document))}
        >
          <Eye className="size-3.5" aria-hidden="true" />
          Preview
        </Button>
      )}
      <DocumentPreviewDialog document={preview} onClose={() => setPreview(null)} />
    </>
  );
}

function asBook(book: ParsedBook): Book {
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    isbn: book.isbn,
    year: book.year,
    copies: book.copies,
    available: book.available,
    document: book.document,
  };
}

/** `search_books` result as a grid of `BookCard`s. */
export function BookResults({ raw }: { raw: string }) {
  const data = parseBooks(raw);
  if (!data) return <UnexpectedToolResult raw={raw} message="The search returned something unexpected." />;
  if (data.items.length === 0) return <ToolNotice>No book matches.</ToolNotice>;

  return (
    <div className="grid gap-2 sm:grid-cols-2" aria-label="Book results">
      {data.items.map((parsed) => {
        const book = asBook(parsed);
        return <BookCard key={book.id} book={book} actions={<BookActions book={parsed} />} />;
      })}
    </div>
  );
}

/** `get_book` result as a single `BookCard`. */
export function BookResult({ raw }: { raw: string }) {
  const data = parseBook(raw);
  if (!data) return <UnexpectedToolResult raw={raw} message="The book details could not be read." />;
  return <BookCard book={asBook(data.item)} actions={<BookActions book={data.item} />} />;
}
