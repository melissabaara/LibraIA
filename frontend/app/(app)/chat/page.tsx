"use client";

import { assistantConfig } from "@/config/assistant";
import { assistantValidations } from "@/config/assistant-validations";
import { AssistantChat, type AssistantConfig } from "@/features/assistant";
import { recoverFromAuthError } from "@/lib/session-client";

/**
 * Human-validation adapters are client-only (functions/JSX), so they are added
 * here, not in the server-safe `assistantConfig` imported by the layout.
 */
const chatConfig: AssistantConfig = { ...assistantConfig, validations: assistantValidations };

/** Full-page chat: the whole page comes from the reusable assistant module. */
export default function ChatPage() {
  return <AssistantChat config={chatConfig} onError={() => void recoverFromAuthError("/chat")} />;
}
