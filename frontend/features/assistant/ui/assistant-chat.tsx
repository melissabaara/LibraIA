"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CopilotChat, useAgent, useConfigureSuggestions, useCopilotKit } from "@copilotkit/react-core/v2";
import type { AbstractAgent } from "@ag-ui/client";

import { apiJson } from "@/lib/api-fetch";

import type { AssistantConfig } from "../config";
import {
  conversationIdFromSearch,
  toAgentMessages,
  type ConversationDetail,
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

/** Resolve once the agent is not running (a thread connect can still be replaying). */
function waitForAgentIdle(agent: AbstractAgent, timeoutMs = 3000): Promise<void> {
  if (!agent.isRunning) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const holder: { unsubscribe?: () => void } = {};
    const finish = () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      holder.unsubscribe?.();
      resolve();
    };
    const subscription = agent.subscribe({ onRunFinalized: finish, onRunFailed: finish });
    holder.unsubscribe = () => subscription.unsubscribe();
    if (!agent.isRunning) finish();
    else timer = setTimeout(finish, timeoutMs);
  });
}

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
 *
 * The agent's memory is the Postgres checkpointer in agent-service (keyed by
 * the namespaced thread id). The visible transcript is Django's own copy,
 * reloaded through `GET /api/chat/conversations/<id>` when switching threads.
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
  const [transcriptLoading, setTranscriptLoading] = useState(true);
  const [transcriptError, setTranscriptError] = useState<string | null>(null);
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const transcriptRequestRef = useRef(0);

  useConfigureSuggestions({ suggestions: config.suggestions ?? [], available: "before-first-message" });

  // Keep `?c=<id>` in sync so a refresh does not switch conversation.
  useEffect(() => {
    writeConversationToUrl(threadId);
  }, [threadId]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPopState = () => {
      const fromUrl = conversationIdFromSearch(window.location.search);
      setTranscriptLoading(true);
      setTranscriptError(null);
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

  // Switching thread: clear the previous transcript, then load Django's copy.
  useEffect(() => {
    if (!isReady) return;
    const requestId = ++transcriptRequestRef.current;
    let cancelled = false;
    agent.setMessages([]);
    agent.setState({});

    const load = async () => {
      const result = await apiJson<ConversationDetail>(`${conversationsUrl}/${encodeURIComponent(threadId)}`, {
        fallback: "Could not load this conversation.",
      });
      if (cancelled || transcriptRequestRef.current !== requestId) return;
      if (result.ok) {
        // A `connectAgent` replay (CopilotKit runner) may still be applying events: wait for it,
        // then Django's transcript wins so the browser and the server never disagree.
        await waitForAgentIdle(agent);
        if (cancelled || transcriptRequestRef.current !== requestId) return;
        agent.setMessages(toAgentMessages(result.data.messages));
      } else if (result.status !== 404 && !result.silent) {
        // 404 = a draft never saved (or deleted): start with an empty conversation.
        setTranscriptError(result.message);
      }
      if (!cancelled && transcriptRequestRef.current === requestId) setTranscriptLoading(false);
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [threadId, agent, isReady, conversationsUrl]);

  const startNewConversation = useCallback(() => {
    if (isReady) {
      agent.setMessages([]);
      agent.setState({});
    }
    setRunError(null);
    setTranscriptError(null);
    setTranscriptLoading(true);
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
      setTranscriptError(null);
      setTranscriptLoading(true);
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
        {transcriptLoading && (
          <div
            role="status"
            className="absolute inset-0 z-10 flex items-start justify-center bg-background/60 pt-8 text-sm text-muted-foreground backdrop-blur-[1px]"
          >
            Loading conversation…
          </div>
        )}
        {transcriptError && (
          <div
            role="alert"
            className="absolute top-3 left-1/2 z-20 w-[min(90%,28rem)] -translate-x-1/2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900 shadow-sm dark:border-red-900 dark:bg-red-950/90 dark:text-red-100"
          >
            {transcriptError}
          </div>
        )}
      </div>
    </div>
  );
}
