import { Quote } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * One cited passage returned by a RAG tool: its reference ("Title, p. 12") and
 * the extracted text. Presentational only, reusable by any document renderer.
 */
export function DocumentSummary({
  reference,
  text,
  className,
}: {
  reference: string;
  text: string;
  className?: string;
}) {
  return (
    <article
      aria-label={reference}
      className={cn(
        "rounded-xl border border-border bg-background p-3 text-sm text-foreground shadow-sm",
        className,
      )}
    >
      <div className="flex items-start gap-2">
        <Quote className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <h4 className="font-medium leading-snug">{reference}</h4>
          {text && <p className="mt-1 line-clamp-4 whitespace-pre-line text-muted-foreground">{text}</p>}
        </div>
      </div>
    </article>
  );
}
