"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CopilotChat, useAgent, useConfigureSuggestions, useCopilotKit } from "@copilotkit/react-core/v2";
import type { AbstractAgent } from "@ag-ui/client";

import type { AssistantConfig } from "../config";
import { failedRunMessage, type RunError } from "../core/run-error";
import { InputWithError, RunErrorContext } from "./run-error-card";
import { Validations } from "./validations";

type Props = {
  config: AssistantConfig;
  /** Called when a run fails: a good place to renew an expired session. */
  onError?: (error: unknown) => void;
};

type ReportOptions = { onlyIfEmpty?: boolean; retryable?: boolean; code?: string };

/**
 * Listens to the agent and reports the end of every run. A failure arrives in two ways:
 *  - `RUN_ERROR` event: the stream started, then the agent or the provider failed (rate limit,
 *    bad key, timeout...). Django already wrote the message in plain words.
 *  - `onRunFailed`: the request itself failed before any stream (backend down, 401, 503...).
 */
function ErrorBridge({
  report,
  agentRef,
}: {
  report: (message: string | null, options?: ReportOptions) => void;
  agentRef: { current: AbstractAgent | null };
}) {
  const { agent } = useAgent();
  // A ref keeps the subscription stable even if the parent re-renders.
  const reportRef = useRef(report);
  useEffect(() => {
    reportRef.current = report;
  }, [report]);

  useEffect(() => {
    agentRef.current = agent;
    const subscription = agent.subscribe({
      onRunInitialized: () => reportRef.current(null),
      onRunErrorEvent: ({ event }) =>
        // A relayed HTTP refusal arrives as "HTTP 503: {json}": keep only the readable part.
        reportRef.current(/^HTTP \d{3}/.test(event.message ?? "") ? failedRunMessage(event.message) : event.message || "The answer failed.", {
          retryable: true,
          code: typeof event.code === "string" ? event.code : undefined,
        }),
      // Never replaces a RUN_ERROR that is already displayed.
      onRunFailed: ({ error }) =>
        reportRef.current(failedRunMessage(error), { onlyIfEmpty: true, retryable: true, code: "request_failed" }),
    });
    return () => {
      subscription.unsubscribe();
      agentRef.current = null;
    };
  }, [agent, agentRef]);

  return null;
}

/**
 * Full-page chat (single session).
 *
 * The thread id is generated in the browser when the page opens: reload the page
 * and you start a new conversation. Django prefixes it with the user id before
 * forwarding it, so two users can never share a thread.
 *
 * Exercise 6 replaces this `useState` with a list of conversations stored in
 * the database.
 */
export function AssistantChat({ config, onError }: Props) {
  const [threadId] = useState(() => crypto.randomUUID());
  const { copilotkit } = useCopilotKit();
  const agentRef = useRef<AbstractAgent | null>(null);
  const [runError, setRunError] = useState<RunError | null>(null);

  useConfigureSuggestions({ suggestions: config.suggestions ?? [], available: "before-first-message" });

  const report = useCallback((message: string | null, options?: ReportOptions) => {
    setRunError((current) =>
      options?.onlyIfEmpty && current
        ? current
        : message
          ? { message, retryable: Boolean(options?.retryable), code: options?.code, occurredAt: new Date() }
          : null,
    );
  }, []);

  // Re-runs the conversation as it stands (the last user message is already in it).
  const retry = useCallback(() => {
    const agent = agentRef.current;
    if (!agent || agent.isRunning) return;
    setRunError(null);
    void copilotkit.runAgent({ agent }).catch(() => undefined);
  }, [copilotkit]);

  const value = useMemo(() => ({ error: runError, retry, dismiss: () => setRunError(null) }), [runError, retry]);

  return (
    <div className="assistant-scope flex h-full min-h-0 flex-col">
      <ErrorBridge report={report} agentRef={agentRef} />
      <RunErrorContext.Provider value={value}>
        <Validations config={config.validations}>
          <CopilotChat
            threadId={threadId}
            className="min-h-0 flex-1"
            chatView={{ input: InputWithError }}
            labels={{ modalHeaderTitle: config.name, ...config.labels }}
            onError={(event) => onError?.(event)}
          />
        </Validations>
      </RunErrorContext.Provider>
    </div>
  );
}
