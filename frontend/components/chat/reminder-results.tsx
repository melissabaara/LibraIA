"use client";

import { ReminderCard } from "@/components/reading/reminder-card";
import { parseReminders } from "@/lib/chat-parsers";

import { ToolNotice, UnexpectedToolResult } from "./tool-notice";

/** `list_reminders` result as a list of `ReminderCard`s. */
export function ReminderResults({ raw }: { raw: string }) {
  const data = parseReminders(raw);
  if (!data) return <UnexpectedToolResult raw={raw} message="The reminder list could not be read." />;
  if (data.items.length === 0) return <ToolNotice>No reminder matches.</ToolNotice>;

  return (
    <div className="flex flex-col gap-2" aria-label="Reading reminders">
      {data.items.map((reminder) => (
        <ReminderCard key={reminder.id} reminder={reminder} />
      ))}
    </div>
  );
}
