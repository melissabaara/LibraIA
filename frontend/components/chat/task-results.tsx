"use client";

import { TaskList } from "@/components/tasks/task-list";
import { parseTasks } from "@/lib/chat-parsers";

import { ToolNotice, UnexpectedToolResult } from "./tool-notice";

/** `list_my_tasks` result as a compact `TaskList`. */
export function TaskResults({ raw }: { raw: string }) {
  const data = parseTasks(raw);
  if (!data) return <UnexpectedToolResult raw={raw} message="The task list could not be read." />;
  if (data.items.length === 0) return <ToolNotice>No task matches.</ToolNotice>;
  return <TaskList tasks={data.items} />;
}
