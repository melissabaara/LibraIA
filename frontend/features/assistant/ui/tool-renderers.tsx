"use client";

import { useRenderTool } from "@copilotkit/react-core/v2";
import type { ReactElement } from "react";

import type { AssistantToolRenderer, ToolRendererProps } from "../config";

/** Registers the exact renderer of one read tool. */
function NamedToolRenderer({ renderer }: { renderer: AssistantToolRenderer }) {
  useRenderTool(
    {
      name: renderer.name,
      parameters: renderer.parameters,
      render: (props) => {
        const parameters = (props.parameters ?? {}) as Record<string, unknown>;
        const view: ToolRendererProps = {
          name: props.name,
          toolCallId: props.toolCallId,
          status: props.status,
          parameters,
          result: props.status === "complete" ? props.result : undefined,
        };
        return renderer.render(view) as ReactElement | null;
      },
    },
    [renderer],
  );
  return null;
}

/** Fallback for tools without their own renderer: a collapsed "Used tool X" line. */
function WildcardToolRenderer() {
  useRenderTool(
    {
      name: "*",
      render: (props) => {
        const name = typeof props?.name === "string" ? props.name : "tool";
        const status =
          props?.status === "complete" ? "done" : props?.status === "executing" ? "running..." : "preparing...";
        return (
          <div
            role="status"
            className="my-1 inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs text-muted-foreground"
          >
            <span className="font-medium text-foreground">Used tool</span>
            <code className="truncate font-mono">{name}</code>
            <span>· {status}</span>
          </div>
        );
      },
    },
    [],
  );
  return null;
}

/**
 * Registers the host-provided read-tool renderers (`useRenderTool`).
 *
 * Mount ONCE, next to `<CopilotChat>` (not inside the message list). The
 * renderers come from `AssistantConfig`/`AssistantToolRenderers` so the
 * assistant module stays free of business components and imports.
 */
export function ToolRenderers({ renderers }: { renderers?: AssistantToolRenderer[] }) {
  return (
    <>
      {renderers?.map((renderer) => (
        <NamedToolRenderer key={renderer.name} renderer={renderer} />
      ))}
      <WildcardToolRenderer />
    </>
  );
}
