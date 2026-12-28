import type { ReactNode } from "react";

import { parseToolError } from "@/lib/chat-parsers";
import { cn } from "@/lib/utils";

export function ToolNotice({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "warning";
}) {
  return (
    <p
      role="status"
      className={cn(
        "rounded-xl border px-3 py-2 text-sm",
        tone === "warning"
          ? "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200"
          : "border-border bg-muted/40 text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

/**
 * Readable message for a result that could not be parsed: the tool's refusal
 * (`{"ok":false,"error":"..."}`) when there is one, otherwise a calm fallback.
 */
export function UnexpectedToolResult({ raw, message }: { raw: string; message: string }) {
  const error = parseToolError(raw);
  if (error) return <ToolNotice tone="warning">{error.error}</ToolNotice>;
  return <ToolNotice>{message}</ToolNotice>;
}
