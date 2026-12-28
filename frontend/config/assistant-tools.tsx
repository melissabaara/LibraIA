"use client";

import type { ReactNode } from "react";
import { z } from "zod";

import { BookResult, BookResults } from "@/components/chat/book-results";
import { DocumentResults } from "@/components/chat/document-results";
import { ReminderResults } from "@/components/chat/reminder-results";
import { TaskResults } from "@/components/chat/task-results";
import type { AssistantToolRenderer } from "@/features/assistant";

function Muted({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function queryLabel(value: unknown): string {
  const query = typeof value === "string" ? value.trim() : "";
  return query ? ` "${query}"` : "";
}

/**
 * Renderers for THIS app's read tools. They live in the host app (not in
 * `features/assistant`) so the chat module stays reusable and ESLint's module
 * boundary holds; the client chat page passes them through `AssistantConfig`.
 */
export const assistantToolRenderers: AssistantToolRenderer[] = [
  {
    name: "search_books",
    parameters: z.object({ query: z.string().optional(), only_available: z.boolean().optional() }),
    render: ({ status, parameters, result }) => {
      if (status === "inProgress") return <Muted>Preparing the search...</Muted>;
      if (status === "executing") return <Muted>Searching the shelves{queryLabel(parameters.query)}...</Muted>;
      return <BookResults raw={result ?? ""} />;
    },
  },
  {
    name: "get_book",
    parameters: z.object({ book_id: z.string().optional() }),
    render: ({ status, result }) => {
      if (status === "inProgress") return <Muted>Preparing the book details...</Muted>;
      if (status === "executing") return <Muted>Opening the book details...</Muted>;
      return <BookResult raw={result ?? ""} />;
    },
  },
  {
    name: "list_my_tasks",
    parameters: z.object({
      status: z.string().optional(),
      query: z.string().optional(),
      project_id: z.string().optional(),
    }),
    render: ({ status, parameters, result }) => {
      if (status === "inProgress") return <Muted>Preparing your tasks...</Muted>;
      if (status === "executing") return <Muted>Listing your tasks{queryLabel(parameters.query)}...</Muted>;
      return <TaskResults raw={result ?? ""} />;
    },
  },
  {
    name: "list_reminders",
    parameters: z.object({ query: z.string().optional(), upcoming: z.boolean().optional() }),
    render: ({ status, parameters, result }) => {
      if (status === "inProgress") return <Muted>Preparing your reminders...</Muted>;
      if (status === "executing") return <Muted>Listing your reminders{queryLabel(parameters.query)}...</Muted>;
      return <ReminderResults raw={result ?? ""} />;
    },
  },
  {
    name: "search_documents",
    parameters: z.object({ query: z.string().optional() }),
    render: ({ status, parameters, result }) => {
      if (status === "inProgress") return <Muted>Preparing the document search...</Muted>;
      if (status === "executing") return <Muted>Searching your documents{queryLabel(parameters.query)}...</Muted>;
      return <DocumentResults raw={result ?? ""} />;
    },
  },
];
