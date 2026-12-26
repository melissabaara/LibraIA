import type { DocumentSummary } from "@/lib/document-upload";

/** A book as `GET /api/library/books` returns it. */
export type Book = {
  id: string;
  title: string;
  author: string;
  isbn: string;
  year: number | null;
  copies: number;
  available: number;
  /** The book's file (a PDF, say), or null. */
  document: DocumentSummary | null;
};

export type Loan = {
  id: string;
  book_title: string;
  book_author: string;
  book_isbn: string;
  borrower: string;
  borrowed_at: string;
  due_at: string;
  returned_at: string | null;
  is_overdue: boolean;
};
