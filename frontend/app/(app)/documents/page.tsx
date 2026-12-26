"use client";

import { Eye, Files, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataTable, type DataTableColumn, type DataTableRow } from "@/components/data-table";
import { DocumentPreviewDialog } from "@/components/document-preview";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { apiJson } from "@/lib/api-fetch";
import { documentUrl, formatLabel, formatSize, type PreviewableDocument } from "@/lib/document-preview";
import { parseSnippet } from "@/lib/highlight";

type DocumentRow = {
  id: string;
  title: string;
  filename: string;
  content_type: string;
  size: number;
  status: "PENDING" | "READY" | "FAILED";
  error: string;
  owner: string;
  created_at: string;
  snippet: string;
};

type Listing = { count: number; results: DocumentRow[]; mode: "typesense" | "database" };

const STATUS_LABEL = { PENDING: "Processing…", READY: "Ready", FAILED: "Failed" } as const;

function Snippet({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
      {parseSnippet(text).map((part, i) =>
        part.match ? (
          <mark key={i} className="rounded bg-primary/20 px-0.5 text-foreground">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </p>
  );
}

/** Documents: upload, search (Typesense or database), preview, delete. */
export default function DocumentsPage() {
  const [query, setQuery] = useState("");
  const [listing, setListing] = useState<Listing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<PreviewableDocument | null>(null);
  const [toDelete, setToDelete] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async (q: string, signal?: AbortSignal) => {
    const result = await apiJson<Listing>(`/api/documents?q=${encodeURIComponent(q)}`, { signal, fallback: "Could not load documents." });
    if (result.ok) {
      setListing(result.data);
      setError(null);
    } else if (!result.silent) {
      setError(result.message);
    }
    setLoading(false);
  }, []);

  // Debounced search: wait for a pause in typing, and cancel the request still in flight.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void load(query, controller.signal).catch(() => undefined), 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, load]);

  // Text extraction runs in Celery: poll while some document is still PENDING.
  const hasPending = listing?.results.some((d) => d.status === "PENDING") ?? false;
  useEffect(() => {
    if (!hasPending) return;
    const timer = setInterval(() => void load(query), 2000);
    return () => clearInterval(timer);
  }, [hasPending, query, load]);

  async function onFiles(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    for (const file of Array.from(files)) {
      const body = new FormData();
      body.append("file", file);
      const result = await apiJson("/api/documents", { method: "POST", body, fallback: `Could not upload ${file.name}.` });
      if (result.ok) toast.success(`${file.name} uploaded`);
      else if (!result.silent) toast.error(result.message);
    }
    setUploading(false);
    if (fileInput.current) fileInput.current.value = "";
    await load(query);
  }

  async function confirmDelete() {
    if (!toDelete) return;
    setDeleting(true);
    const result = await apiJson(`/api/documents/${toDelete.id}`, { method: "DELETE", fallback: "Could not delete the document." });
    setDeleting(false);
    if (result.ok) {
      toast.success("Document deleted");
      setToDelete(null);
      await load(query);
    } else if (!result.silent) {
      toast.error(result.message);
    }
  }

  const columns: DataTableColumn[] = [
    {
      key: "title",
      label: "Title",
      render: (row) => {
        const document = row as unknown as DocumentRow;
        return (
          <div>
            <span className="font-medium">{document.title}</span>
            <span className="ml-2 text-xs text-muted-foreground">{document.filename}</span>
            <Snippet text={document.snippet} />
          </div>
        );
      },
    },
    { key: "type", label: "Type", render: (row) => formatLabel((row as unknown as DocumentRow).content_type, (row as unknown as DocumentRow).filename) },
    { key: "size", label: "Size", render: (row) => formatSize((row as unknown as DocumentRow).size) },
    {
      key: "status",
      label: "Status",
      render: (row) => {
        const document = row as unknown as DocumentRow;
        return <span title={document.error || undefined}>{STATUS_LABEL[document.status]}</span>;
      },
    },
    { key: "owner", label: "Owner", defaultVisible: false },
    { key: "created_at", label: "Added", render: (row) => new Date((row as unknown as DocumentRow).created_at).toLocaleDateString() },
    {
      key: "actions",
      label: "",
      render: (row) => {
        const document = row as unknown as DocumentRow;
        return (
          <div className="flex justify-end gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Preview ${document.title}`}
              onClick={() =>
                setPreview({ name: document.filename, mime: document.content_type, url: documentUrl(document.id), size: document.size })
              }
            >
              <Eye className="size-4" />
            </Button>
            <Button variant="ghost" size="icon" aria-label={`Delete ${document.title}`} onClick={() => setToDelete(document)}>
              <Trash2 className="size-4" />
            </Button>
          </div>
        );
      },
    },
  ];

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-6 overflow-auto px-4 py-8 sm:px-6 lg:px-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
            <Files className="size-3.5" /> Library files
          </p>
          <h1 className="font-serif text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl dark:text-slate-50">Documents</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
            PDF, Word, text and images. Text is extracted in the background, then searchable
            {listing && query ? ` (search: ${listing.mode === "typesense" ? "Typesense" : "database"})` : ""}.
          </p>
        </div>
        <div>
          <input ref={fileInput} type="file" multiple hidden onChange={(event) => void onFiles(event.target.files)} />
          <Button className="h-10 rounded-xl px-4 shadow-sm shadow-indigo-600/20" onClick={() => fileInput.current?.click()} disabled={uploading}>
            <Upload className="size-4" /> {uploading ? "Uploading…" : "Upload"}
          </Button>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <Input
          type="search"
          className="h-10 rounded-xl border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-950/40"
          placeholder="Search in titles and contents…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label="Search documents"
        />
      </div>

      <DataTable
        columns={columns}
        rows={(listing?.results ?? []) as unknown as DataTableRow[]}
        getRowId={(row) => (row as unknown as DocumentRow).id}
        loading={loading}
        error={error ? <p className="text-center text-sm text-destructive">{error}</p> : undefined}
        emptyMessage={query ? `No document matches “${query}”.` : "No document yet. Upload one to get started."}
      />

      <DocumentPreviewDialog document={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete this document?"
        description={`“${toDelete?.title ?? ""}” will be removed, along with its search entry. This cannot be undone.`}
        onConfirm={() => void confirmDelete()}
        pending={deleting}
      />
    </div>
  );
}
