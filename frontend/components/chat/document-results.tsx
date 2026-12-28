"use client";

import { DocumentSummary } from "@/features/assistant/ui/document-summary";
import { parsePassages } from "@/lib/chat-parsers";

import { ToolNotice, UnexpectedToolResult } from "./tool-notice";

/** RAG `search_documents` result as a list of cited `DocumentSummary` cards. */
export function DocumentResults({ raw }: { raw: string }) {
  const data = parsePassages(raw);
  if (!data) return <UnexpectedToolResult raw={raw} message="The document search returned something unexpected." />;
  if (data.items.length === 0) return <ToolNotice>No passage matches.</ToolNotice>;

  return (
    <div className="flex flex-col gap-2" aria-label="Document passages">
      {data.items.map((passage, index) => (
        <DocumentSummary
          key={`${passage.document_id ?? "passage"}-${index}`}
          reference={passage.reference}
          text={passage.text}
        />
      ))}
    </div>
  );
}
