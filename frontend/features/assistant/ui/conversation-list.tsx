"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ChevronLeft, ChevronRight, MessageSquare, Pencil, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

import { conversationTitle, type ConversationSummary } from "../core/conversations";
import {
  clampSidebarWidth,
  dragSidebarWidth,
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_OPEN_DRAG_THRESHOLD,
  SIDEBAR_RAIL_WIDTH,
  shouldCollapseSidebar,
} from "../core/sidebar";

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
 * Drag the right edge to resize it; dragging it under the collapse threshold
 * hides it. The collapsed rail and the chevron button bring it back.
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
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(SIDEBAR_DEFAULT_WIDTH);
  const [dragging, setDragging] = useState(false);
  const savedWidthRef = useRef(SIDEBAR_DEFAULT_WIDTH);
  const cleanupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => cleanupDragRef.current?.(), []);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    cleanupDragRef.current?.();

    const startX = event.clientX;
    const startWidth = width;
    let latest = startWidth;
    setDragging(true);

    const onMove = (moveEvent: PointerEvent) => {
      latest = dragSidebarWidth(startWidth + moveEvent.clientX - startX);
      setWidth(latest);
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cleanupDragRef.current = null;
    };
    const onUp = () => {
      stop();
      setDragging(false);
      if (shouldCollapseSidebar(latest)) {
        savedWidthRef.current = startWidth;
        setWidth(startWidth);
        setCollapsed(true);
      } else {
        const next = clampSidebarWidth(latest);
        savedWidthRef.current = next;
        setWidth(next);
      }
    };

    cleanupDragRef.current = stop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const resizeWithKeyboard = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      const next = clampSidebarWidth(width - 24);
      savedWidthRef.current = next;
      setWidth(next);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = clampSidebarWidth(width + 24);
      savedWidthRef.current = next;
      setWidth(next);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      savedWidthRef.current = width;
      setCollapsed(true);
    }
  };

  const collapse = () => {
    savedWidthRef.current = width;
    setCollapsed(true);
  };

  const expand = () => {
    setWidth(savedWidthRef.current);
    setCollapsed(false);
  };

  const startOpenDrag = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    cleanupDragRef.current?.();

    const startX = event.clientX;
    let opened = false;
    let latest = savedWidthRef.current;

    const onMove = (moveEvent: PointerEvent) => {
      const distance = moveEvent.clientX - startX;
      if (distance <= 0) return;
      if (!opened && distance >= SIDEBAR_OPEN_DRAG_THRESHOLD) {
        opened = true;
        setCollapsed(false);
      }
      if (opened) {
        latest = clampSidebarWidth(SIDEBAR_RAIL_WIDTH + distance);
        savedWidthRef.current = latest;
        setWidth(latest);
      }
    };
    const stop = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cleanupDragRef.current = null;
    };
    const onUp = () => {
      stop();
      if (opened) {
        setWidth(latest);
      }
    };

    cleanupDragRef.current = stop;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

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

  if (collapsed) {
    return (
      <aside
        className="flex shrink-0 flex-col items-center gap-2 border-r border-border bg-muted/30 p-1.5"
        style={{ width: SIDEBAR_RAIL_WIDTH }}
      >
        <button
          type="button"
          onClick={expand}
          onPointerDown={startOpenDrag}
          aria-label="Show conversations"
          title="Show conversations — drag right"
          className="inline-flex size-8 touch-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronRight aria-hidden className="size-4" />
        </button>
        <div aria-hidden className="h-10 w-0.5 rounded-full bg-border" />
      </aside>
    );
  }

  return (
    <aside
      className={cn(
        "relative flex min-w-0 shrink-0 flex-col overflow-hidden border-r border-border bg-muted/30",
        !dragging && "transition-[width] duration-200 ease-out",
      )}
      style={{ width }}
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize conversations"
        aria-valuemin={SIDEBAR_MIN_WIDTH}
        aria-valuemax={SIDEBAR_MAX_WIDTH}
        aria-valuenow={Math.round(width)}
        tabIndex={0}
        title="Drag to resize or collapse"
        onPointerDown={startResize}
        onKeyDown={resizeWithKeyboard}
        className="group absolute inset-y-0 -right-1 z-20 flex w-2 cursor-col-resize touch-none items-center justify-center outline-none focus-visible:bg-ring/20"
      >
        <span
          aria-hidden
          className="h-10 w-0.5 rounded-full bg-border transition-colors group-hover:bg-primary/60 group-focus-visible:bg-primary"
        />
      </div>

      <div className="flex flex-col gap-2 border-b border-border p-3">
        <Button type="button" onClick={onNew} className="w-full justify-center gap-1.5">
          <Plus aria-hidden className="size-4" />
          New conversation
        </Button>
        <div className="flex items-center justify-between gap-2">
          <p className="px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Conversations</p>
          <button
            type="button"
            onClick={collapse}
            aria-label="Hide conversations"
            title="Hide conversations"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <ChevronLeft aria-hidden className="size-3.5" />
          </button>
        </div>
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
