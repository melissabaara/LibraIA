"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { useAgent, useInterrupt, useRenderTool } from "@copilotkit/react-core/v2";
import type { AbstractAgent } from "@ag-ui/client";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import type {
  AssistantValidationsConfig,
  ValidationAction,
  ValidationCustomEdit,
  ValidationDescriptor,
  ValidationField,
  ValidationFieldEdit,
} from "../config";
import {
  buildDecisionPayload,
  parseHitlInterrupt,
  toInterruptActions,
  type ChosenDecision,
  type DecisionChoice,
  type DecisionRecord,
  type InterruptAction,
  type ParsedInterrupt,
} from "../core/validations";

/** Write tools of the agent that pause for a human decision (same list as `app/agent.py`). */
const WRITE_TOOL_NAMES = [
  "borrow_book",
  "return_book",
  "create_book",
  "delete_book",
  "create_task",
  "update_task",
  "delete_task",
  "create_reminder",
  "update_reminder",
  "delete_reminder",
] as const;

/** Decisions taken in this conversation, keyed by tool call id (or fallback key). */
const DecisionTraceContext = createContext<Record<string, DecisionRecord>>({});

const DECISION_LABELS: Record<DecisionChoice, string> = {
  approve: "Approved",
  edit: "Edited",
  reject: "Rejected",
};

const TRACE_LABELS: Record<DecisionChoice, string> = {
  approve: "You approved",
  edit: "You edited and approved",
  reject: "You rejected",
};

function approveChoice(descriptor: ValidationDescriptor, action: ValidationAction): ChosenDecision {
  return { type: "approve", descriptor, args: action.args, summary: descriptor.summary };
}

function rejectChoice(descriptor: ValidationDescriptor, action: ValidationAction): ChosenDecision {
  return { type: "reject", descriptor, args: action.args, summary: descriptor.summary };
}

function fallbackDescriptor(action: ValidationAction): ValidationDescriptor {
  return {
    title: "Confirmation needed",
    summary: `Decline ${action.name.replaceAll("_", " ")}`,
    details: null,
  };
}

function PromptShell({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto my-2 w-full max-w-3xl rounded-xl border border-border bg-background p-4 text-sm text-foreground shadow-sm">
      {children}
    </div>
  );
}

function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="mt-3 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      {children}
    </p>
  );
}

function DecisionTraceLine({ toolCallId }: { toolCallId: string }) {
  const decisions = useContext(DecisionTraceContext);
  const record = decisions[toolCallId];
  if (!record) return null;
  const rejected = record.decision === "reject";
  return (
    <div
      role="status"
      className="my-1.5 inline-flex max-w-full items-start gap-2 rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-sm"
    >
      <span
        aria-hidden
        className={cn(
          "mt-1.5 size-1.5 shrink-0 rounded-full",
          rejected ? "bg-[var(--chat-danger)]" : "bg-[var(--chat-ok)]",
        )}
      />
      <span className="min-w-0">
        <span className={cn("font-medium", rejected && "text-[var(--chat-danger)]")}>
          {TRACE_LABELS[record.decision]}:
        </span>{" "}
        <span>{record.summary}</span>
      </span>
    </div>
  );
}

/** Registers the trace renderer of one write tool (read tools keep the default rendering). */
function WriteToolTrace({ name }: { name: string }) {
  useRenderTool(
    {
      name,
      parameters: z.any(),
      render: ({ toolCallId }) => <DecisionTraceLine toolCallId={toolCallId} />,
    },
    [name],
  );
  return null;
}

function EditForm({
  descriptor,
  edit,
  submitting,
  onSubmit,
  onCancel,
}: {
  descriptor: ValidationDescriptor;
  edit: ValidationFieldEdit;
  submitting: boolean;
  onSubmit: (choice: ChosenDecision) => void;
  onCancel: () => void;
}) {
  const idPrefix = useId();
  const [values, setValues] = useState<Record<string, string>>(() => ({ ...edit.initialValues }));
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const message = edit.validate?.(values) ?? null;
    if (message) {
      setError(message);
      return;
    }
    const args = edit.toArgs(values);
    const summary = edit.summarize ? edit.summarize(args) : descriptor.summary;
    setError(null);
    onSubmit({ type: "edit", descriptor, args, summary });
  }

  function setField(field: ValidationField, value: string) {
    setValues((previous) => ({ ...previous, [field.name]: value }));
  }

  return (
    <form onSubmit={submit} className="mt-3 flex flex-col gap-3">
      {edit.fields.map((field) => {
        const id = `${idPrefix}-${field.name}`;
        const value = values[field.name] ?? "";
        return (
          <div key={field.name} className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-sm font-medium">
              {field.label}
            </label>
            {field.type === "textarea" ? (
              <Textarea id={id} required={field.required} rows={3} value={value} onChange={(e) => setField(field, e.target.value)} />
            ) : field.type === "select" ? (
              <select
                id={id}
                required={field.required}
                value={value}
                onChange={(e) => setField(field, e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2.5 text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <option value="">Choose…</option>
                {field.options?.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                id={id}
                type={field.type}
                required={field.required}
                min={field.min}
                value={value}
                onChange={(e) => setField(field, e.target.value)}
              />
            )}
          </div>
        );
      })}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={submitting}>
          {submitting ? "Sending…" : "Approve edited"}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={submitting} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Renders a host-provided edit form (e.g. the catalogue's `BookForm`). */
function CustomEditForm({
  edit,
  submitting,
  onSubmit,
  onCancel,
}: {
  edit: ValidationCustomEdit;
  submitting: boolean;
  onSubmit: (args: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  return <>{edit.render({ submitting, onSubmit, onCancel })}</>;
}

type HitlPromptProps = {
  parsed: ParsedInterrupt;
  agent: AbstractAgent;
  resolve: (payload?: unknown, interruptId?: string) => Promise<unknown>;
  validations?: AssistantValidationsConfig;
  onDecided: (records: Array<{ key: string; record: DecisionRecord }>) => void;
};

function HitlPrompt({ parsed, agent, resolve, validations, onDecided }: HitlPromptProps) {
  const [actions] = useState<InterruptAction[]>(() => toInterruptActions(parsed.raw, agent.messages));
  const [descriptors, setDescriptors] = useState<ValidationDescriptor[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(() =>
    validations ? null : "Human confirmation is not configured for this assistant.",
  );
  const [choices, setChoices] = useState<Array<ChosenDecision | null>>(() => actions.map(() => null));
  const [editing, setEditing] = useState<number | null>(null);
  const [dialogIndex, setDialogIndex] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!validations) return;
    const controller = new AbortController();
    Promise.all(actions.map((action) => validations.describe(action, controller.signal)))
      .then((loaded) => {
        if (!controller.signal.aborted) setDescriptors(loaded);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        if (reason instanceof DOMException && reason.name === "AbortError") return;
        setLoadError(reason instanceof Error ? reason.message : "Could not load the details of this action.");
      });
    return () => controller.abort();
  }, [actions, validations]);

  async function send(finalChoices: ChosenDecision[]) {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const matched = toInterruptActions(parsed.raw, agent.messages);
      const { payload, records } = buildDecisionPayload(matched, finalChoices);
      onDecided(records);
      await resolve(payload, parsed.id);
    } catch (reason) {
      submittingRef.current = false;
      setSubmitting(false);
      setError(reason instanceof Error ? reason.message : "Could not send your decision.");
    }
  }

  function choose(index: number, choice: ChosenDecision) {
    if (actions.length === 1) {
      void send([choice]);
      return;
    }
    setChoices((previous) => previous.map((item, position) => (position === index ? choice : item)));
  }

  if (loadError) {
    const declines = actions.map((action) => ({
      type: "reject" as const,
      descriptor: fallbackDescriptor(action),
      args: action.args,
      summary: fallbackDescriptor(action).summary,
    }));
    return (
      <PromptShell>
        <p className="font-medium">Confirmation needed</p>
        <p className="mt-1 text-muted-foreground">{loadError}</p>
        <div className="mt-3 flex justify-end">
          <Button size="sm" variant="outline" disabled={submitting} onClick={() => void send(declines)}>
            {submitting ? "Sending…" : "Reject"}
          </Button>
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
      </PromptShell>
    );
  }

  if (!descriptors) {
    return (
      <PromptShell>
        <p className="text-muted-foreground">Checking the details of this action…</p>
      </PromptShell>
    );
  }

  // A single deletion is always confirmed in a dialog (never an inline prompt).
  if (actions.length === 1 && descriptors[0].destructive) {
    const descriptor = descriptors[0];
    return (
      <ConfirmDialog
        open
        onOpenChange={(open) => {
          if (!open && !submittingRef.current) void send([rejectChoice(descriptor, actions[0])]);
        }}
        title={descriptor.title}
        description={descriptor.details}
        confirmLabel="Delete"
        onConfirm={() => void send([approveChoice(descriptor, actions[0])])}
        pending={submitting}
      />
    );
  }

  if (actions.length === 1) {
    const descriptor = descriptors[0];
    const action = actions[0];
    const edit = descriptor.edit;
    return (
      <PromptShell>
        <p className="font-medium">{descriptor.title}</p>
        <div className="mt-2">{descriptor.details}</div>
        {editing === 0 && edit ? (
          "render" in edit ? (
            <CustomEditForm
              edit={edit}
              submitting={submitting}
              onSubmit={(args) => {
                const summary = edit.summarize?.(args) ?? descriptor.summary;
                setEditing(null);
                choose(0, { type: "edit", descriptor, args, summary });
              }}
              onCancel={() => setEditing(null)}
            />
          ) : (
            <EditForm
              descriptor={descriptor}
              edit={edit}
              submitting={submitting}
              onSubmit={(choice) => {
                setEditing(null);
                choose(0, choice);
              }}
              onCancel={() => setEditing(null)}
            />
          )
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            {action.allowed.includes("approve") && (
              <Button size="sm" disabled={submitting} onClick={() => choose(0, approveChoice(descriptor, action))}>
                {submitting ? "Sending…" : "Approve"}
              </Button>
            )}
            {action.allowed.includes("edit") && edit && (
              <Button size="sm" variant="outline" disabled={submitting} onClick={() => setEditing(0)}>
                Edit
              </Button>
            )}
            {action.allowed.includes("reject") && (
              <Button size="sm" variant="outline" disabled={submitting} onClick={() => choose(0, rejectChoice(descriptor, action))}>
                Reject
              </Button>
            )}
          </div>
        )}
        {error && <ErrorNote>{error}</ErrorNote>}
      </PromptShell>
    );
  }

  const decided = choices.filter((choice) => choice !== null).length;
  return (
    <PromptShell>
      <p className="font-medium">{actions.length} actions need your confirmation</p>
      <div className="mt-3 flex flex-col gap-2">
        {actions.map((action, index) => {
          const descriptor = descriptors[index];
          const edit = descriptor.edit;
          const choice = choices[index];
          return (
            <div key={`${action.key}-${index}`} className="rounded-md border border-border p-3">
              <p className="font-medium">{descriptor.title}</p>
              <div className="mt-1.5">{descriptor.details}</div>
              {choice && (
                <p className="mt-2 text-xs font-medium text-muted-foreground">
                  Selected: {DECISION_LABELS[choice.type]}
                </p>
              )}
              {editing === index && edit ? (
                "render" in edit ? (
                  <CustomEditForm
                    edit={edit}
                    submitting={submitting}
                    onSubmit={(args) => {
                      const summary = edit.summarize?.(args) ?? descriptor.summary;
                      setEditing(null);
                      choose(index, { type: "edit", descriptor, args, summary });
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <EditForm
                    descriptor={descriptor}
                    edit={edit}
                    submitting={submitting}
                    onSubmit={(edited) => {
                      setEditing(null);
                      choose(index, edited);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                )
              ) : descriptor.destructive ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {action.allowed.includes("approve") && (
                    <Button
                      size="sm"
                      variant={choice?.type === "approve" ? "default" : "destructive"}
                      disabled={submitting}
                      onClick={() => setDialogIndex(index)}
                    >
                      Delete…
                    </Button>
                  )}
                  {action.allowed.includes("reject") && (
                    <Button
                      size="sm"
                      variant={choice?.type === "reject" ? "destructive" : "outline"}
                      disabled={submitting}
                      onClick={() => choose(index, rejectChoice(descriptor, action))}
                    >
                      Reject
                    </Button>
                  )}
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap gap-2">
                  {action.allowed.includes("approve") && (
                    <Button
                      size="sm"
                      variant={choice?.type === "approve" ? "default" : "outline"}
                      disabled={submitting}
                      onClick={() => choose(index, approveChoice(descriptor, action))}
                    >
                      Approve
                    </Button>
                  )}
                  {action.allowed.includes("edit") && edit && (
                    <Button
                      size="sm"
                      variant={choice?.type === "edit" ? "default" : "outline"}
                      disabled={submitting}
                      onClick={() => setEditing(index)}
                    >
                      Edit
                    </Button>
                  )}
                  {action.allowed.includes("reject") && (
                    <Button
                      size="sm"
                      variant={choice?.type === "reject" ? "destructive" : "outline"}
                      disabled={submitting}
                      onClick={() => choose(index, rejectChoice(descriptor, action))}
                    >
                      Reject
                    </Button>
                  )}
                </div>
              )}
              {descriptor.destructive && dialogIndex === index && (
                <ConfirmDialog
                  open
                  onOpenChange={(open) => {
                    if (!open) setDialogIndex(null);
                  }}
                  title={descriptor.title}
                  description={descriptor.details}
                  confirmLabel="Delete"
                  onConfirm={() => {
                    setDialogIndex(null);
                    choose(index, approveChoice(descriptor, action));
                  }}
                  pending={submitting}
                />
              )}
            </div>
          );
        })}
      </div>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">
          {decided === actions.length
            ? "All actions have a decision."
            : `${actions.length - decided} still need a decision.`}
        </p>
        <Button
          size="sm"
          disabled={decided !== actions.length || submitting}
          onClick={() => void send(choices.filter((choice): choice is ChosenDecision => choice !== null))}
        >
          {submitting ? "Sending…" : "Confirm decisions"}
        </Button>
      </div>
    </PromptShell>
  );
}

/**
 * Human-in-the-loop confirmation UI and decision trace.
 *
 * Mount ONCE around `<CopilotChat>` (in `AssistantChat`):
 *  - `useInterrupt` shows the confirmation card / delete dialog when
 *    `HumanInTheLoopMiddleware` pauses a write tool;
 *  - the decision is recorded in a React context (keyed by tool call id) BEFORE
 *    resuming, and the renderers registered for the write tools show it inside
 *    the conversation after the card disappears.
 */
export function Validations({
  config,
  children,
}: {
  config?: AssistantValidationsConfig;
  children: ReactNode;
}) {
  const { agent } = useAgent();
  const [decisions, setDecisions] = useState<Record<string, DecisionRecord>>({});

  const recordDecisions = useCallback((records: Array<{ key: string; record: DecisionRecord }>) => {
    setDecisions((current) => {
      const next = { ...current };
      for (const { key, record } of records) next[key] = record;
      return next;
    });
  }, []);

  useInterrupt({
    render: ({ event, interrupt, interrupts, resolve, cancel }) => {
      const parsed = parseHitlInterrupt(event.value, interrupt);
      if (!parsed) {
        return (
          <PromptShell>
            <p className="font-medium">The assistant paused</p>
            <p className="mt-1 text-muted-foreground">
              {interrupts.length > 0
                ? "This confirmation has no supported form."
                : "This prompt is not a confirmation request."}
            </p>
            <div className="mt-3 flex justify-end">
              <Button size="sm" variant="outline" onClick={() => void cancel()}>
                Dismiss
              </Button>
            </div>
          </PromptShell>
        );
      }
      return (
        <HitlPrompt
          key={parsed.id}
          parsed={parsed}
          agent={agent}
          resolve={resolve}
          validations={config}
          onDecided={recordDecisions}
        />
      );
    },
  });

  return (
    <DecisionTraceContext.Provider value={decisions}>
      {WRITE_TOOL_NAMES.map((name) => (
        <WriteToolTrace key={name} name={name} />
      ))}
      {children}
    </DecisionTraceContext.Provider>
  );
}
