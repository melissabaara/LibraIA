import type { Message } from "@ag-ui/client";

/** A conversation as Django's list endpoint returns it. */
export type ConversationSummary = {
  id: string;
  title: string;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
};

/** One stored message of a conversation (our own transcript, not the checkpointer). */
export type ConversationMessage = {
  id: number;
  role: "user" | "assistant";
  content: string;
  created_at: string;
};

export type ConversationDetail = ConversationSummary & {
  messages: ConversationMessage[];
};

/** `EnvelopePagination` response of `GET /api/v1/chat/conversations`. */
export type ConversationListResponse = {
  count: number;
  next: string | null;
  previous: string | null;
  results: ConversationSummary[];
};

export const UNTITLED_CONVERSATION = "New conversation";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isConversationId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Read `?c=<uuid>` from a location search. Ignore anything else. */
export function conversationIdFromSearch(search: string): string | null {
  const value = new URLSearchParams(search).get("c");
  return value && isConversationId(value) ? value : null;
}

export function conversationTitle(conversation: Pick<ConversationSummary, "title">): string {
  return conversation.title.trim() || UNTITLED_CONVERSATION;
}

/** Rebuild AG-UI messages from Django's stored transcript for `<CopilotChat>`. */
export function toAgentMessages(messages: ConversationMessage[]): Message[] {
  return messages
    .filter((message) => message.role === "user" || message.role === "assistant")
    .map((message) => ({
      id: String(message.id),
      role: message.role,
      content: message.content,
    }));
}
