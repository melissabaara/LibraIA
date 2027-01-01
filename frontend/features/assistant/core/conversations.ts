/** A conversation as Django's list endpoint returns it. */
export type ConversationSummary = {
  id: string;
  title: string;
  last_message_at: string | null;
  created_at: string;
  updated_at: string;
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
