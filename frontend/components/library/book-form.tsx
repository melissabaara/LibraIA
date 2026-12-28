"use client";

import { DocumentField, isUploading } from "@/components/document-field";
import { FormDialog } from "@/components/form-dialog";
import type { Book } from "@/components/library/book-types";
import { fieldDocumentFrom, provisionalIds } from "@/lib/document-upload";
import { useProvisionalDocuments } from "@/lib/use-provisional-documents";

/** What the form sends to whoever submits it (the catalogue page or the chat confirmation). */
export type BookPayload = {
  title: string;
  author: string;
  isbn: string;
  year: number | null;
  copies: number;
  /** Only present when the file field is shown (catalogue page). */
  document_id?: string | null;
};

export type BookFormInitial = {
  title?: string;
  author?: string;
  isbn?: string;
  year?: number | string | null;
  copies?: number | string | null;
};

type Props = {
  /** The book to edit, or null to create one. */
  book: Book | null;
  /** Starting values when creating from a pre-filled source (e.g. a chat tool call). */
  initialValues?: BookFormInitial;
  /** The container decides what "submit" means. Return an error message, or null when accepted. */
  submit: (payload: BookPayload) => Promise<string | null>;
  onClose: () => void;
  /** The catalogue page shows the file field; chat creation attaches files in exercise 5. */
  showDocumentField?: boolean;
};

/**
 * Create / edit a book (admin). Mount it ONLY while it is open: closing it
 * unmounts it, which abandons any file uploaded but never saved.
 *
 * The API call and the success toast are injected through `submit`, so the
 * exact same form (validation, provisional files, errors) is used by the
 * catalogue page and by the chat confirmation card.
 *
 * Provisional upload flow: the file is uploaded when picked (DocumentField),
 * the form sends `document_id` on submit, and the server attaches it.
 *   - omitted `document_id` = keep the current file
 *   - `null`                = remove it
 *   - a new id              = replace it
 */
export function BookForm({ book, initialValues, submit, onClose, showDocumentField = true }: Props) {
  const { documents, setDocuments, markSubmitted } = useProvisionalDocuments(book?.document ? [fieldDocumentFrom(book.document)] : []);
  const seed = book ?? initialValues;

  async function handleSubmit(values: Record<string, string>): Promise<string | null> {
    const payload: BookPayload = {
      title: values.title,
      author: values.author,
      isbn: values.isbn ?? "",
      year: values.year ? Number(values.year) : null,
      copies: values.copies ? Number(values.copies) : 1,
    };
    if (showDocumentField) {
      const [newId] = provisionalIds(documents);
      if (newId) payload.document_id = newId;
      else if (book?.document && documents.length === 0) payload.document_id = null;
    }

    const error = await submit(payload);
    if (error) return error; // the dialog stays open, the upload stays usable
    markSubmitted();
    return null;
  }

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={book ? "Edit book" : "Add a book"}
      fields={[
        { name: "title", label: "Title", required: true },
        { name: "author", label: "Author", required: true },
        { name: "isbn", label: "ISBN" },
        { name: "year", label: "Year", type: "number", min: 0 },
        { name: "copies", label: "Copies", type: "number", required: true, min: 1 },
      ]}
      initialValues={{
        title: seed?.title ?? "",
        author: seed?.author ?? "",
        isbn: seed?.isbn ?? "",
        year: seed?.year != null && seed.year !== "" ? String(seed.year) : "",
        copies: String(seed?.copies ?? 1),
      }}
      submitLabel={book ? "Save changes" : "Add book"}
      submitDisabled={isUploading(documents)}
      onSubmit={handleSubmit}
      extra={
        showDocumentField ? (
          <DocumentField
            label="Book file"
            value={documents}
            onChange={setDocuments}
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
            hint="Optional: a PDF, an image or a Word file."
          />
        ) : undefined
      }
    />
  );
}
