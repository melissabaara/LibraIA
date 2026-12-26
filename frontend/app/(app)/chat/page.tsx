"use client";

import { assistantConfig } from "@/config/assistant";
import { AssistantChat } from "@/features/assistant";
import { recoverFromAuthError } from "@/lib/session-client";

/** Full-page chat: the whole page comes from the reusable assistant module. */
export default function ChatPage() {
  return (
    <div className="h-full bg-[radial-gradient(ellipse_at_top,_rgba(99,102,241,0.08),_transparent_50%)] dark:bg-[radial-gradient(ellipse_at_top,_rgba(129,140,248,0.12),_transparent_50%)]">
      <AssistantChat config={assistantConfig} onError={() => void recoverFromAuthError("/chat")} />
    </div>
  );
}
