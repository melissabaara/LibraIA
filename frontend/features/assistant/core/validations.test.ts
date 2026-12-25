import { describe, expect, it } from "vitest";

import type { ValidationDescriptor } from "../config";
import {
  buildDecisionPayload,
  fallbackDecisionKey,
  matchActionToolCalls,
  parseHitlInterrupt,
  REJECT_MESSAGE,
  toInterruptActions,
  type ChosenDecision,
} from "./validations";

const interrupt = {
  id: "interrupt-1",
  reason: "langgraph:interrupt",
  metadata: {
    langgraph: {
      raw: {
        action_requests: [
          { name: "borrow_book", args: { book_id: "book-1" }, description: "Confirm this action" },
          { name: "delete_task", args: { task_id: "task-1" }, description: "Confirm this action" },
        ],
        review_configs: [
          { action_name: "borrow_book", allowed_decisions: ["approve", "edit", "reject"] },
          { action_name: "delete_task", allowed_decisions: ["approve", "reject"] },
        ],
      },
    },
  },
};

const descriptor: ValidationDescriptor = {
  title: "Borrow a book?",
  summary: "Borrow “Fluent Python”",
  details: null,
};

describe("parseHitlInterrupt", () => {
  it("reads the LangGraph middleware payload from metadata.langgraph.raw", () => {
    const parsed = parseHitlInterrupt(interrupt, interrupt);
    expect(parsed?.id).toBe("interrupt-1");
    expect(parsed?.raw.action_requests).toEqual([
      { name: "borrow_book", args: { book_id: "book-1" } },
      { name: "delete_task", args: { task_id: "task-1" } },
    ]);
  });

  it("accepts event.value as a JSON string", () => {
    const parsed = parseHitlInterrupt(JSON.stringify(interrupt), undefined);
    expect(parsed?.id).toBe("interrupt-1");
    expect(parsed?.raw.action_requests).toHaveLength(2);
  });

  it("ignores interrupts that are not human-validation requests", () => {
    expect(parseHitlInterrupt({ id: "x", metadata: {} }, { id: "x" })).toBeNull();
    expect(parseHitlInterrupt("not json", { id: "x" })).toBeNull();
  });
});

describe("matchActionToolCalls", () => {
  it("maps actions to the tool call ids of the last assistant message", () => {
    const actions = [
      { name: "borrow_book", args: {} },
      { name: "delete_task", args: {} },
    ];
    const messages = [
      { role: "user", content: "go" },
      {
        role: "assistant",
        toolCalls: [
          { id: "call-1", function: { name: "borrow_book" } },
          { id: "call-2", function: { name: "delete_task" } },
        ],
      },
    ];
    expect(matchActionToolCalls(messages, actions)).toEqual(["call-1", "call-2"]);
  });

  it("aligns two calls with the same name in order", () => {
    const actions = [
      { name: "delete_task", args: { task_id: "a" } },
      { name: "delete_task", args: { task_id: "b" } },
    ];
    const messages = [
      {
        role: "assistant",
        toolCalls: [
          { id: "call-a", function: { name: "delete_task" } },
          { id: "call-b", function: { name: "delete_task" } },
        ],
      },
    ];
    expect(matchActionToolCalls(messages, actions)).toEqual(["call-a", "call-b"]);
  });
});

describe("toInterruptActions", () => {
  it("keeps the allowed decisions of each review config", () => {
    const parsed = parseHitlInterrupt(interrupt, interrupt);
    const actions = toInterruptActions(parsed!.raw, []);
    expect(actions[0].allowed).toEqual(["approve", "edit", "reject"]);
    expect(actions[1].allowed).toEqual(["approve", "reject"]);
    expect(actions[0].key).toBe(fallbackDecisionKey("borrow_book", { book_id: "book-1" }));
  });
});

describe("fallbackDecisionKey", () => {
  it("is stable regardless of argument key order", () => {
    expect(fallbackDecisionKey("create_book", { b: 2, a: 1 })).toBe(
      fallbackDecisionKey("create_book", { a: 1, b: 2 }),
    );
  });
});

describe("buildDecisionPayload", () => {
  const parsed = parseHitlInterrupt(interrupt, interrupt)!;
  const actions = toInterruptActions(parsed.raw, [
    {
      role: "assistant",
      toolCalls: [
        { id: "call-1", function: { name: "borrow_book" } },
        { id: "call-2", function: { name: "delete_task" } },
      ],
    },
  ]);

  it("builds aligned approve / reject decisions and trace records", () => {
    const choices: ChosenDecision[] = [
      { type: "approve", descriptor, args: { book_id: "book-1" }, summary: descriptor.summary },
      {
        type: "reject",
        descriptor: { ...descriptor, summary: "Delete task “Test”" },
        args: { task_id: "task-1" },
        summary: "Delete task “Test”",
      },
    ];
    const { payload, records } = buildDecisionPayload(actions, choices);
    expect(payload).toEqual({
      decisions: [{ type: "approve" }, { type: "reject", message: REJECT_MESSAGE }],
    });
    expect(records.map((entry) => entry.key)).toEqual(["call-1", "call-2"]);
    expect(records[0].record.decision).toBe("approve");
    expect(records[1].record.summary).toBe("Delete task “Test”");
  });

  it("builds an edit decision with the tool name and edited args", () => {
    const { payload, records } = buildDecisionPayload(actions, [
      { type: "approve", descriptor, args: actions[0].args, summary: descriptor.summary },
      {
        type: "edit",
        descriptor,
        args: { task_id: "task-1", title: "New title" },
        summary: "Update task “New title”",
      },
    ]);
    expect(payload.decisions[1]).toEqual({
      type: "edit",
      edited_action: { name: "delete_task", args: { task_id: "task-1", title: "New title" } },
    });
    expect(records[1].record).toEqual({
      decision: "edit",
      summary: "Update task “New title”",
      args: { task_id: "task-1", title: "New title" },
    });
  });
});
