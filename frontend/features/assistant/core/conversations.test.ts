import { describe, expect, it } from "vitest";

import {
  conversationIdFromSearch,
  conversationTitle,
  isConversationId,
  toAgentMessages,
  UNTITLED_CONVERSATION,
} from "./conversations";

const ID = "123e4567-e89b-12d3-a456-426614174000";

describe("conversation helpers", () => {
  it("reads a UUID from the URL and ignores anything else", () => {
    expect(conversationIdFromSearch(`?c=${ID}`)).toBe(ID);
    expect(conversationIdFromSearch("?c=not-a-uuid")).toBeNull();
    expect(conversationIdFromSearch("?c=%3Cscript%3E")).toBeNull();
    expect(conversationIdFromSearch("")).toBeNull();
    expect(isConversationId(ID.toUpperCase())).toBe(true);
  });

  it("shows a placeholder title while the generated one is still blank", () => {
    expect(conversationTitle({ title: "" })).toBe(UNTITLED_CONVERSATION);
    expect(conversationTitle({ title: "  " })).toBe(UNTITLED_CONVERSATION);
    expect(conversationTitle({ title: "Library hours" })).toBe("Library hours");
  });

  it("maps the stored transcript to AG-UI messages", () => {
    const messages = toAgentMessages([
      { id: 1, role: "user", content: "Hello", created_at: "2026-01-01T00:00:00Z" },
      { id: 2, role: "assistant", content: "Hi!", created_at: "2026-01-01T00:00:01Z" },
    ]);
    expect(messages).toEqual([
      { id: "1", role: "user", content: "Hello" },
      { id: "2", role: "assistant", content: "Hi!" },
    ]);
  });
});
