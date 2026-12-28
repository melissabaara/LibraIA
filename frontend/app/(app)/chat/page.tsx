"use client";

import { assistantConfig } from "@/config/assistant";
import { assistantToolRenderers } from "@/config/assistant-tools";
import { assistantValidations } from "@/config/assistant-validations";
import { AssistantChat, ToolRenderers, type AssistantConfig } from "@/features/assistant";
import { recoverFromAuthError } from "@/lib/session-client";

/**
 * Human-validation adapters and tool renderers are client-only (functions/JSX),
 * so they are added here, not in the server-safe `assistantConfig` imported by
 * the layout.
 */
const chatConfig: AssistantConfig = {
  ...assistantConfig,
  validations: assistantValidations,
  toolRenderers: assistantToolRenderers,
};

/** Full-page chat: the whole page comes from the reusable assistant module. */
export default function ChatPage() {
  return (
    <div className="h-full bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.08),_transparent_50%)] dark:bg-[radial-gradient(ellipse_at_top,_rgba(129,140,248,0.12),_transparent_50%)]">
      <ToolRenderers renderers={chatConfig.toolRenderers} />
      <AssistantChat config={chatConfig} onError={() => void recoverFromAuthError("/chat")} />
    </div>
  );
}
