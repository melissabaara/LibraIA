"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CopilotChat, useAgent, useConfigureSuggestions, useCopilotKit } from "@copilotkit/react-core/v2";
import type { AbstractAgent } from "@ag-ui/client";

import { apiJson } from "@/lib/api-fetch";

import type { AssistantConfig } from "../config";
import {
  conversationIdFromSearch,
  type ConversationListResponse,
  type ConversationSummary,
} from "../core/conversations";
import { failedRunMessage, type RunError } from "../core/run-error";
import { ConversationList } from "./conversation-list";
import { InputWithError, RunErrorContext } from "./run-error-card";
import { Validations } from "./validations";

type Props = {
  config: AssistantConfig;
  /** Called when a run fails: a good place to renew an expired session. */
  onError?: (error: unknown) => void;
};

type ReportOptions = { onlyIfEmpty?: boolean; retryable?: boolean; code?: string };

const DEFAULT_CONVERSATIONS_URL = "/api/chat/conversations";
const LIST_PAGE_SIZE = 100;
const REFRESH_DELAYS_MS = [0, 3000, 9000];

/**
 * Listens to the agent and reports the end of every run. A failure arrives in two ways:
 *  - `RUN_ERROR` event: the stream started, then the agent or the provider failed (rate limit,
 *    bad key, timeout...). Django already wrote the message in plain words.
 *  - `onRunFailed`: the request itself failed before any stream (backend down, 401, 503...).
 */
function ErrorBridge({
  report,
  onRunDone,
  agentRef,
}: {
  report: (message: string | null, options?: ReportOptions) => void;
  onRunDone: () => void;
  agentRef: { current: AbstractAgent | null };
}) {
  const { agent } = useAgent();
  // Refs keep the subscription stable even if the parent re-renders.
  const reportRef = useRef(report);
  const doneRef = useRef(onRunDone);
  useEffect(() => {
    reportRef.current = report;
  }, [report]);
  useEffect(() => {
    doneRef.current = onRunDone;
  }, [onRunDone]);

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
      onRunFinalized: () => doneRef.current(),
    });
    return () => {
      subscription.unsubscribe();
      agentRef.current = null;
    };
  }, [agent, agentRef]);

  return null;
}

function writeConversationToUrl(threadId: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (url.searchParams.get("c") === threadId) return;
  url.searchParams.set("c", threadId);
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

function initialThreadId(): string {
  const fromUrl = typeof window !== "undefined" ? conversationIdFromSearch(window.location.search) : null;
  return fromUrl ?? crypto.randomUUID();
}

/**
 * Full-page chat with a conversation panel.
 *
 * The thread id lives in the URL (`?c=<uuid>`): a refresh keeps the same
 * conversation. "New conversation" creates a browser-side draft UUID; Django
 * only stores the conversation when the first message is sent.
 */
export function AssistantChat({ config, onError }: Props) {
  const conversationsUrl = (config.conversationsUrl ?? DEFAULT_CONVERSATIONS_URL).replace(/\/$/, "");
  const [threadId, setThreadId] = useState(initialThreadId);
  const threadIdRef = useRef(threadId);
  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  const { agent, isReady } = useAgent();
  const { copilotkit } = useCopilotKit();
  const agentRef = useRef<AbstractAgent | null>(null);
  const [runError, setRunError] = useState<RunError | null>(null);

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useConfigureSuggestions({ suggestions: config.suggestions ?? [], available: "before-first-message" });

  // Keep `?c=<id>` in sync so a refresh does not switch conversation.
  useEffect(() => {
    writeConversationToUrl(threadId);
  }, [threadId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const fromUrl = conversationIdFromSearch(window.location.search);
      setThreadId(fromUrl ?? crypto.randomUUID());
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const applyConversations = useCallback((result: Awaited<ReturnType<typeof apiJson<ConversationListResponse>>>) => {
    if (result.ok) {
      setConversations(result.data.results ?? []);
      setListError(null);
    } else if (!result.silent) {
      setListError(result.message);
    }
    setListLoading(false);
  }, []);

  const refreshConversations = useCallback(async () => {
    const result = await apiJson<ConversationListResponse>(`${conversationsUrl}?page_size=${LIST_PAGE_SIZE}`, {
      fallback: "Could not load conversations.",
    });
    applyConversations(result);
  }, [applyConversations, conversationsUrl]);

  useEffect(() => {
    let cancelled = false;
    const query = apiJson<ConversationListResponse>(`${conversationsUrl}?page_size=${LIST_PAGE_SIZE}`, {
      fallback: "Could not load conversations.",
    });
    void query.then((result) => {
      if (!cancelled) applyConversations(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyConversations, conversationsUrl]);

  const clearRefreshTimers = useCallback(() => {
    for (const timer of refreshTimersRef.current) clearTimeout(timer);
    refreshTimersRef.current = [];
  }, []);

  useEffect(() => () => clearRefreshTimers(), [clearRefreshTimers]);

  // After an answer: re-read the list now, then at 3 s and 9 s (the title is generated in Celery).
  const refreshAfterAnswer = useCallback(() => {
    clearRefreshTimers();
    for (const delay of REFRESH_DELAYS_MS) {
      const timer = setTimeout(() => void refreshConversations(), delay);
      refreshTimersRef.current.push(timer);
    }
  }, [clearRefreshTimers, refreshConversations]);

  const startNewConversation = useCallback(() => {
    if (isReady) {
      agent.setMessages([]);
      agent.setState({});
    }
    setRunError(null);
    setThreadId(crypto.randomUUID());
  }, [agent, isReady]);

  const selectConversation = useCallback(
    (id: string) => {
      if (id === threadIdRef.current) return;
      if (isReady) {
        agent.setMessages([]);
        agent.setState({});
      }
      setRunError(null);
      setThreadId(id);
    },
    [agent, isReady],
  );

  const renameConversation = useCallback(
    async (id: string, title: string): Promise<boolean> => {
      const result = await apiJson<ConversationSummary>(`${conversationsUrl}/${id}`, {
        method: "PATCH",
        json: { title },
        fallback: "Could not rename the conversation.",
      });
      if (!result.ok) {
        if (!result.silent) setListError(result.message);
        return false;
      }
      setConversations((current) => current.map((item) => (item.id === id ? { ...item, ...result.data } : item)));
      setListError(null);
      return true;
    },
    [conversationsUrl],
  );

  const deleteConversation = useCallback(
    async (id: string): Promise<boolean> => {
      const result = await apiJson<null>(`${conversationsUrl}/${id}`, {
        method: "DELETE",
        fallback: "Could not delete the conversation.",
      });
      if (!result.ok) {
        if (!result.silent) setListError(result.message);
        return false;
      }
      setConversations((current) => current.filter((item) => item.id !== id));
      setListError(null);
      if (id === threadIdRef.current) startNewConversation();
      return true;
    },
    [conversationsUrl, startNewConversation],
  );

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
    <div className="assistant-scope flex h-full min-h-0">
      <ConversationList
        conversations={conversations}
        activeId={threadId}
        loading={listLoading}
        error={listError}
        onRefresh={() => void refreshConversations()}
        onNew={startNewConversation}
        onSelect={selectConversation}
        onRename={renameConversation}
        onDelete={deleteConversation}
      />
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <ErrorBridge report={report} onRunDone={refreshAfterAnswer} agentRef={agentRef} />
        <RunErrorContext.Provider value={value}>
          <Validations config={config.validations}>
            <CopilotChat
              key={threadId}
              threadId={threadId}
              className="min-h-0 flex-1"
              chatView={{ input: InputWithError }}
              labels={{ modalHeaderTitle: config.name, ...config.labels }}
              onError={(event) => onError?.(event)}
            />
          </Validations>
        </RunErrorContext.Provider>
      </div>
    </div>
  );
}
