import type { AssistantConfig } from "@/features/assistant";

import { PRODUCT } from "./product";

/** The assistant of THIS app. Change names, labels and suggestions here. */
export const assistantConfig: AssistantConfig = {
  name: PRODUCT.assistantName,
  runtimeUrl: "/api/copilotkit",
  conversationsUrl: "/api/chat/conversations",
  labels: {
    welcomeMessageText: "Welcome to LibraIA. Ask me about the shelves, your loans or your reading reminders.",
    chatInputPlaceholder: "Search the shelves or ask Libra…",
  },
  suggestions: [
    { title: "Find a book", message: "What books are available in the library right now?" },
    { title: "My reminders", message: "What are my upcoming reading reminders?" },
    { title: "What can you do?", message: "What can you do for me right now?" },
  ],
};
