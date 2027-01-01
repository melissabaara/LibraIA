# Module `features/assistant`

A reusable AI chat: it knows **no business domain**. Everything specific to your application goes through
`AssistantConfig` (`config/assistant.ts`).

## The pieces

| File | Role |
|---|---|
| `config.ts` | The contract with the host app: name, runtime route, labels, suggestions, validations, tool renderers. |
| `ui/assistant-provider.tsx` | `<CopilotKit>`, to mount once in the layout of the signed-in pages. |
| `ui/assistant-chat.tsx` | The chat page (`<CopilotChat>`), `?c=<id>` thread id, stored transcript reload. |
| `ui/conversation-list.tsx` | Side panel: conversations, new draft, rename, delete; resizable and collapsible by dragging its edge. |
| `core/conversations.ts` | Types and pure helpers for the conversation API (URL id, transcript mapping). |
| `ui/validations.tsx` | Human-in-the-loop confirmation cards (`useInterrupt`) and the decision trace. |
| `ui/tool-renderers.tsx` | Registers the host-provided read-tool renderers (`useRenderTool`) and the `*` fallback. |
| `ui/document-summary.tsx` | Presentational cited-passage card used by RAG renderers. |
| `server/runtime.ts` | The CopilotKit runtime on the Next side (the BFF): an `HttpAgent` towards Django. |
| `theme.css` | Theme scoped to `.assistant-scope` (the accent follows `--primary`). |

## The path of a message

```
CopilotChat (browser)
  → /api/copilotkit            (Next route, `app/api/copilotkit`): reads the `access` cookie
  → Django /api/v1/chat/agui   (auth, permissions, quota): stamps the identity
  → agent-service              (LangGraph + LLM): returns a stream of AG-UI events
```

The browser **never** talks to Django or to the agent directly: tokens stay in `httpOnly` cookies and are readable by no
script of the page.

Conversations: the list, transcript, rename and delete live in Django
(`conversationsUrl`); the browser only keeps a draft UUID until the first
message. The agent's own memory is the server-side checkpointer (thread id =
conversation UUID, namespaced by user in Django).

## What is deliberately missing (your exercises)

- attachments → exercise 5;
- RAG over the documents → exercise 7.

Human-validation cards (`useInterrupt`) and tool renderers (`useRenderTool`) are already here; the host app supplies their
business content through `AssistantConfig` (`validations` and `toolRenderers`).

## Boundary rule

The project's ESLint forbids this folder from importing the application (`@/components/...` other than `ui`,
`@/lib/...` other than `api-fetch` and `utils`). That is what keeps it reusable: to use it in another app, copy the
folder and write your own `AssistantConfig`.

## When a run fails

Every failure reaches the user as a card above the input ("The answer did not come through", a **Try again**
button, collapsed details). `ui/assistant-chat.tsx` subscribes to the agent and handles both cases:

| What failed | How it arrives | Where the text comes from |
|---|---|---|
| The provider (rate limit, bad key, 500...), the agent (down, too slow) | `RUN_ERROR` event inside the stream | Django (`apps/chat/services/agui.py`, `friendly_error`) |
| The request itself (Django down, 401, 503) | `onRunFailed` / `RUN_ERROR` "HTTP 503: {...}" | The BFF's `{"error": ...}` body (`core/run-error.ts`) |

Add a new case by adding a rule to `_ERROR_RULES` in Django: the card needs no change.
