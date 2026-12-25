/**
 * Pure logic of the human-in-the-loop confirmation card (no React, unit-tested).
 *
 * The interrupt comes from LangGraph's `HumanInTheLoopMiddleware`:
 *   interrupt.metadata.langgraph.raw = {
 *     action_requests: [{ name, args, description }],
 *     review_configs: [{ action_name, allowed_decisions: ["approve", "edit", "reject"] }],
 *   }
 * Decisions are sent back in the same order as `action_requests`:
 *   { decisions: [{ type: "approve" | "edit" | "reject", ... }] }
 */
import type { ValidationAction, ValidationDescriptor } from "../config";

export type DecisionChoice = "approve" | "edit" | "reject";

export type HitlRaw = {
  action_requests: ValidationAction[];
  review_configs?: Array<{ action_name: string; allowed_decisions?: string[] }>;
};

export type ParsedInterrupt = {
  id: string;
  raw: HitlRaw;
};

export type InterruptAction = ValidationAction & {
  /** Tool call id found in the assistant message, when known. */
  toolCallId: string | null;
  /** Key used by the decision trace: tool call id, or a name+args fallback. */
  key: string;
  /** Decisions the agent middleware allows for this action. */
  allowed: DecisionChoice[];
};

export type ChosenDecision = {
  type: DecisionChoice;
  descriptor: ValidationDescriptor;
  /** The arguments the tool will run with: original (approve/reject) or edited (edit). */
  args: Record<string, unknown>;
  /** Plain-words summary kept in the trace. */
  summary: string;
};

export type DecisionRecord = {
  decision: DecisionChoice;
  summary: string;
  args: Record<string, unknown>;
};

export type LangGraphDecision =
  | { type: "approve" }
  | { type: "edit"; edited_action: { name: string; args: Record<string, unknown> } }
  | { type: "reject"; message: string };

export const REJECT_MESSAGE = "The user declined.";

const ALL_DECISIONS: DecisionChoice[] = ["approve", "edit", "reject"];

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parseJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseRaw(value: unknown): { raw: HitlRaw; id: string | null } | null {
  const record = asRecord(value);
  if (!record) return null;
  const metadata = asRecord(record.metadata);
  const langgraph = asRecord(metadata?.langgraph);
  // Standard interrupt: metadata.langgraph.raw. Tolerate a raw payload or a legacy wrapper.
  const candidates = [langgraph?.raw, record.raw, record.value, record];
  for (const candidate of candidates) {
    const rawRecord = asRecord(candidate);
    if (!rawRecord || !Array.isArray(rawRecord.action_requests)) continue;

    const actionRequests = rawRecord.action_requests.flatMap((item): ValidationAction[] => {
      const action = asRecord(item);
      if (!action || typeof action.name !== "string" || !action.name) return [];
      return [{ name: action.name, args: asRecord(action.args) ?? {} }];
    });
    if (actionRequests.length === 0) continue;

    const reviewConfigs = Array.isArray(rawRecord.review_configs)
      ? rawRecord.review_configs.flatMap((item) => {
          const config = asRecord(item);
          if (!config || typeof config.action_name !== "string") return [];
          const allowed = Array.isArray(config.allowed_decisions)
            ? config.allowed_decisions.filter((decision): decision is string => typeof decision === "string")
            : undefined;
          return [{ action_name: config.action_name, allowed_decisions: allowed }];
        })
      : undefined;

    return {
      raw: { action_requests: actionRequests, review_configs: reviewConfigs },
      id: typeof record.id === "string" ? record.id : null,
    };
  }
  return null;
}

/**
 * Read the LangGraph HITL payload from what `useInterrupt.render` receives.
 * `event.value` is the interrupt (or its JSON string); `interrupt` is the same object.
 * Returns null when this interrupt is not a human-validation request.
 */
export function parseHitlInterrupt(eventValue: unknown, interrupt?: unknown): ParsedInterrupt | null {
  const found = parseRaw(interrupt) ?? parseRaw(parseJson(eventValue));
  if (!found) return null;
  const interruptId = asRecord(interrupt)?.id;
  const id = found.id ?? (typeof interruptId === "string" ? interruptId : null);
  if (!id) return null;
  return { id, raw: found.raw };
}

/**
 * Match `action_requests` with the tool call ids of the last assistant message.
 * The middleware builds `action_requests` from the tool calls in order, so
 * matching by name (and consuming each call once) keeps duplicate names aligned.
 */
export function matchActionToolCalls(messages: unknown, actions: ValidationAction[]): Array<string | null> {
  const list = Array.isArray(messages) ? messages : [];
  for (let index = list.length - 1; index >= 0; index -= 1) {
    const message = asRecord(list[index]);
    if (!message || message.role !== "assistant" || !Array.isArray(message.toolCalls)) continue;

    const pool = message.toolCalls.flatMap((item) => {
      const call = asRecord(item);
      if (!call || typeof call.id !== "string") return [];
      const fn = asRecord(call.function);
      return [{ id: call.id, name: typeof fn?.name === "string" ? fn.name : undefined }];
    });
    if (pool.length === 0) continue;

    let matched = 0;
    const ids = actions.map((action) => {
      const position = pool.findIndex((call) => call.name === action.name);
      if (position < 0) return null;
      const [call] = pool.splice(position, 1);
      matched += 1;
      return call.id;
    });
    if (matched > 0) return ids;
  }
  return actions.map(() => null);
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? String(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

/** Fallback trace key when the tool call id cannot be found (name + sorted args). */
export function fallbackDecisionKey(name: string, args: unknown): string {
  return `fallback:${name}:${stableStringify(args)}`;
}

function allowedDecisions(raw: HitlRaw, action: ValidationAction, index: number): DecisionChoice[] {
  const byIndex = raw.review_configs?.[index];
  const config =
    byIndex?.action_name === action.name
      ? byIndex
      : raw.review_configs?.find((candidate) => candidate.action_name === action.name);
  const listed = (config?.allowed_decisions ?? []).filter(
    (decision): decision is DecisionChoice => decision === "approve" || decision === "edit" || decision === "reject",
  );
  return listed.length > 0 ? listed : ALL_DECISIONS;
}

export function toInterruptActions(raw: HitlRaw, messages: unknown): InterruptAction[] {
  const ids = matchActionToolCalls(messages, raw.action_requests);
  return raw.action_requests.map((action, index) => {
    const toolCallId = ids[index] ?? null;
    return {
      ...action,
      toolCallId,
      key: toolCallId ?? fallbackDecisionKey(action.name, action.args),
      allowed: allowedDecisions(raw, action, index),
    };
  });
}

/** Build the middleware resume payload and the trace records, aligned with `actions`. */
export function buildDecisionPayload(
  actions: InterruptAction[],
  choices: ChosenDecision[],
): {
  payload: { decisions: LangGraphDecision[] };
  records: Array<{ key: string; record: DecisionRecord }>;
} {
  if (choices.length !== actions.length) {
    throw new Error("Every action needs a decision.");
  }
  const decisions = actions.map((action, index): LangGraphDecision => {
    const choice = choices[index];
    if (choice.type === "edit") {
      return { type: "edit", edited_action: { name: action.name, args: choice.args } };
    }
    if (choice.type === "reject") {
      return { type: "reject", message: REJECT_MESSAGE };
    }
    return { type: "approve" };
  });
  const records = actions.map((action, index) => ({
    key: action.key,
    record: {
      decision: choices[index].type,
      summary: choices[index].summary,
      args: choices[index].args,
    },
  }));
  return { payload: { decisions }, records };
}
