import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { AssistantToolRenderer } from "../config";
import { ToolRenderers } from "./tool-renderers";

const { renderTool } = vi.hoisted(() => ({ renderTool: vi.fn() }));

vi.mock("@copilotkit/react-core/v2", () => ({ useRenderTool: renderTool }));

type RegisteredRenderer = {
  name: string;
  render: (props: {
    name: string;
    toolCallId: string;
    status: "inProgress" | "executing" | "complete";
    parameters?: Record<string, unknown>;
    result?: string;
  }) => ReactElement | null;
};

function callFor(name: string): RegisteredRenderer {
  const call = renderTool.mock.calls.find(([config]) => (config as RegisteredRenderer).name === name);
  if (!call) throw new Error(`No renderer registered for ${name}`);
  return call[0] as RegisteredRenderer;
}

beforeEach(() => {
  renderTool.mockClear();
});

describe("ToolRenderers", () => {
  it("registers each host renderer by tool name plus the wildcard fallback", () => {
    const custom = vi.fn(() => <p>custom output</p>);
    const renderers: AssistantToolRenderer[] = [
      {
        name: "search_books",
        parameters: z.object({ query: z.string().optional() }),
        render: custom,
      },
    ];

    renderToStaticMarkup(createElement(ToolRenderers, { renderers }));

    expect(renderTool).toHaveBeenCalledTimes(2);
    expect(callFor("search_books")).toBeDefined();
    expect(callFor("*")).toBeDefined();
  });

  it("passes the result only once the tool call is complete", () => {
    const custom = vi.fn(() => <p>cards</p>);
    renderToStaticMarkup(
      createElement(ToolRenderers, {
        renderers: [{ name: "search_books", parameters: z.object({}), render: custom }],
      }),
    );

    const registered = callFor("search_books");
    registered.render({
      name: "search_books",
      toolCallId: "call-1",
      status: "executing",
      parameters: { query: "python" },
      result: "ignored while running",
    });
    expect(custom).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "executing", parameters: { query: "python" }, result: undefined }),
    );

    registered.render({
      name: "search_books",
      toolCallId: "call-1",
      status: "complete",
      parameters: { query: "python" },
      result: "[]",
    });
    expect(custom).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "complete", parameters: { query: "python" }, result: "[]" }),
    );
  });

  it("renders unknown tools as a compact Used tool line", () => {
    renderToStaticMarkup(createElement(ToolRenderers, { renderers: [] }));
    const wildcard = callFor("*");
    const html = renderToStaticMarkup(
      wildcard.render({ name: "create_task", toolCallId: "call-2", status: "executing" }),
    );
    expect(html).toContain("Used tool");
    expect(html).toContain("create_task");
    expect(html).toContain("running");
  });
});
