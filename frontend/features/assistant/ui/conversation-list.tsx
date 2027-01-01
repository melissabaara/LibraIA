"use client";

import { useState, type FormEvent } from "react";
import { MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { conversationTitle, type ConversationSummary } from "../core/conversations";

type Props = {
  conversations: ConversationSummary[];
  activeId: string;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNew: () => void;
  onSelect: (id: string) => void;
  /** Returns false when the rename failed (the error is shown above the list). */
  onRename: (id: string, title: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
};

/**
 * Side panel of the chat: the signed-in user's conversations, newest first.
 *
 * A draft (UUID created in the browser, not sent yet) is NOT in the list: Django
 * only creates the conversation on the first message.
 */
export function ConversationList({
  conversations,
  activeId,
  loading,
  error,
  onRefresh,
  onNew,
  onSelect,
  onRename,
  onDelete,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const startRename = (conversation: ConversationSummary) => {
    setEditingId(conversation.id);
    setDraftTitle(conversation.title);
  };

  const cancelRename = () => {
    setEditingId(null);
    setDraftTitle("");
  };

  const submitRename = async (event: FormEvent, id: string) => {
    event.preventDefault();
    const title = draftTitle.trim();
    if (!title || renaming) return;
    setRenaming(true);
    const ok = await onRename(id, title);
    setRenaming(false);
    if (ok) cancelRename();
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    await onDelete(pendingDelete.id);
    setDeleting(false);
    setPendingDelete(null);
  };

  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-muted/30">
      <div className="flex flex-col gap-2 border-b border-border p-3">
        <Button type="button" onClick={onNew} className="w-full justify-center gap-1.5">
          <Plus aria-hidden className="size-4" />
          New conversation
        </Button>
        <p className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Conversations</p>
      </div>

      {error && (
        <div role="alert" className="mx-3 mt-3 rounded-md border border-red-300 bg-red-50 p-2 text-xs text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-100">
          <p>{error}</p>
          <button type="button" onClick={onRefresh} className="mt-1 font-medium underline underline-offset-2">
            Try again
          </button>
        </div>
      )}

      <nav aria-label="Conversations" className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading && conversations.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">Loading conversations…</p>
        ) : conversations.length === 0 ? (
          <p className="px-2 py-3 text-sm text-muted-foreground">
            No conversations yet. Start a new one: it appears here after your first message.
          </p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {conversations.map((conversation) => {
              const active = conversation.id === activeId;
              const title = conversationTitle(conversation);
              const editing = editingId === conversation.id;
              return (
                <li key={conversation.id}>
                  {editing ? (
                    <form onSubmit={(event) => void submitRename(event, conversation.id)} className="flex items-center gap-1 px-1 py-0.5">
                      <Input
                        autoFocus
                        value={draftTitle}
                        onChange={(event) => setDraftTitle(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") cancelRename();
                        }}
                        maxLength={120}
                        aria-label="Conversation title"
                        className="h-8 text-sm"
                        disabled={renaming}
                      />
                      <Button type="submit" size="sm" disabled={renaming || !draftTitle.trim()}>
                        Save
                      </Button>
                    </form>
                  ) : (
                    <div
                      className={cn(
                        "group flex items-center gap-1 rounded-md px-1 transition-colors",
                        active ? "bg-accent text-accent-foreground" : "hover:bg-muted",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => onSelect(conversation.id)}
                        aria-current={active ? "true" : undefined}
                        title={title}
                        className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-2 text-left text-sm"
                      >
                        <MessageSquare aria-hidden className="size-3.5 shrink-0 opacity-60" />
                        <span className="truncate">{title}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => startRename(conversation)}
                        aria-label={`Rename ${title}`}
                        title="Rename"
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md opacity-0 transition-opacity group-hover:opacity-70 hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Pencil aria-hidden className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingDelete(conversation)}
                        aria-label={`Delete ${title}`}
                        title="Delete"
                        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-opacity group-hover:opacity-70 hover:text-destructive hover:opacity-100 focus-visible:opacity-100"
                      >
                        <Trash2 aria-hidden className="size-3.5" />
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </nav>

      <ConfirmDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open && !deleting) setPendingDelete(null);
        }}
        title="Delete this conversation?"
        description={
          pendingDelete
            ? `“${conversationTitle(pendingDelete)}” and its messages will be permanently deleted.`
            : ""
        }
        confirmLabel="Delete"
        pending={deleting}
        onConfirm={() => void confirmDelete()}
      />
    </aside>
  );
}
