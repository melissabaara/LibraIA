import type { CopilotChatLabels } from "@copilotkit/react-core/v2";
import type { ReactElement, ReactNode } from "react";
import type { ZodType } from "zod";

/**
 * Contract between the assistant module and the app hosting it.
 *
 * The module holds NO business knowledge: the assistant name, the first
 * suggestions, the routes and the human-validation descriptions all come from
 * this config. Later exercises add fields here (conversation list URL...).
 */
export type AssistantSuggestion = { title: string; message: string };

/** A field the user may change in an "Edit" confirmation form. */
export type ValidationField = {
  name: string;
  label: string;
  type: "text" | "number" | "textarea" | "date" | "datetime-local" | "select";
  required?: boolean;
  /** Minimum for `number` fields. */
  min?: number;
  options?: { value: string; label: string }[];
};

/** One write tool call waiting for the user's decision. */
export type ValidationAction = {
  name: string;
  args: Record<string, unknown>;
};

/** What the host app shows for one pending tool call (read data from the database, not the model's text). */
export type ValidationDescriptor = {
  /** Question shown as the card title, e.g. "Borrow a book?". */
  title: string;
  /** Plain-words summary kept in the decision trace, e.g. "Borrow “Fluent Python”". */
  summary: string;
  /** Details read from the database through the BFF (never the model's text). */
  details: ReactNode;
  /** Deletions are always confirmed in a dialog. */
  destructive?: boolean;
  /** Present when the user may edit the arguments before approving. */
  edit?: ValidationEdit;
};

/** Props given to a host-provided edit form (for example the catalogue's `BookForm`). */
export type ValidationEditProps = {
  submitting: boolean;
  /** Send the edited tool arguments as the user's decision. */
  onSubmit: (args: Record<string, unknown>) => void;
  onCancel: () => void;
};

export type ValidationFieldEdit = {
  fields: ValidationField[];
  initialValues: Record<string, string>;
  /** Check the edited values; return a message, or null when valid. */
  validate?: (values: Record<string, string>) => string | null;
  /** Build the tool arguments from the edited values. */
  toArgs: (values: Record<string, string>) => Record<string, unknown>;
  /** Summary for the trace once the arguments were edited. */
  summarize?: (args: Record<string, unknown>) => string;
};

export type ValidationCustomEdit = {
  /** Host-provided form; it owns its own validation and calls `onSubmit` with the tool arguments. */
  render: (props: ValidationEditProps) => ReactNode;
  /** Summary for the trace once the arguments were edited. */
  summarize?: (args: Record<string, unknown>) => string;
};

export type ValidationEdit = ValidationFieldEdit | ValidationCustomEdit;

/** What `render` receives for a tool call in the chat. `parameters` is {} while streaming. */
export type ToolRendererProps = {
  name: string;
  toolCallId: string;
  status: "inProgress" | "executing" | "complete";
  parameters: Record<string, unknown>;
  /** Only present when `status === "complete"`. */
  result: string | undefined;
};

/** One renderer of a read tool's result (registered with `useRenderTool`). */
export type AssistantToolRenderer = {
  name: string;
  /** Zod (or Standard Schema) schema of the tool arguments. */
  parameters: ZodType;
  render: (props: ToolRendererProps) => ReactElement | null;
};

export type AssistantValidationsConfig = {
  /**
   * Describe one pending tool call for the confirmation card. Must use the
   * app's BFF (so permissions and session apply), never trust the model's text,
   * and throw a readable error when the entity cannot be loaded.
   */
  describe: (action: ValidationAction, signal: AbortSignal) => Promise<ValidationDescriptor>;
};

export type AssistantConfig = {
  /** Displayed name of the assistant. */
  name: string;
  /** Agent id in the CopilotKit runtime (must match `app/api/copilotkit`). */
  agentId?: string;
  /** CopilotKit runtime route (the BFF), e.g. `/api/copilotkit`. */
  runtimeUrl: string;
  /**
   * Conversation API (the BFF), e.g. `/api/chat/conversations`.
   * `GET` lists, `GET /<id>` returns the stored transcript, `PATCH /<id>` renames,
   * `DELETE /<id>` deletes. Defaults to `/api/chat/conversations`.
   */
  conversationsUrl?: string;
  labels?: Partial<CopilotChatLabels>;
  /** Proposals shown on the empty conversation. */
  suggestions?: AssistantSuggestion[];
  /**
   * Human-in-the-loop cards. Host-specific (functions, JSX), so the server
   * layout must NOT put it in the config it passes to `AssistantProvider`;
   * add it in the client page that renders `AssistantChat`.
   */
  validations?: AssistantValidationsConfig;
  /**
   * Read-tool result renderers (book cards, task lists...). Host-specific JSX,
   * so add them in the client page like `validations`, never in the layout.
   */
  toolRenderers?: AssistantToolRenderer[];
};
