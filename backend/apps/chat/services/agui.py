"""AG-UI relay: Django sits between the browser and agent-service.

Why go through Django at all? Authentication, authorisation, rate limiting and
audit live here. Django never trusts the client: it overrides `threadId` and
`forwardedProps` before forwarding, so the identity the agent sees is the one
Django authenticated.

The relay MUST be asynchronous (see `apps.core.proxy.async_proxy_stream`).
"""
from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass, field

import httpx
from django.conf import settings
from django.core import signing

from apps.core.proxy import async_proxy_stream

logger = logging.getLogger(__name__)

AGUI_STREAM_PATH = "/api/v1/agui/stream"
AGUI_TIMEOUT = 180

# Signed short-lived identity stamped by Django, relayed untouched by the agent
# to the MCP server. The dedicated salt refuses tokens signed for another use.
DELEGATION_SALT = "agent-delegation"
DELEGATION_MAX_AGE = 300  # seconds


def make_delegation(user) -> str:
    """Sign 'this user' for the duration of an agent run."""
    return signing.dumps({"u": str(user.pk)}, salt=DELEGATION_SALT)


DEFAULT_ERROR = "The assistant ran into an error. Please try again in a moment."
_ERROR_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (
        re.compile(r"rate.?limit|429|quota|resource.?exhausted|too many requests", re.I),
        "The AI provider is saturated (quota reached). Try again in a few minutes.",
    ),
    (
        re.compile(r"context.?(length|window)|too many tokens|maximum.*tokens|token limit", re.I),
        "The conversation became too long for the model. Start a new one.",
    ),
    (re.compile(r"timeout|timed out|deadline", re.I), "The assistant is taking too long. Try again in a moment."),
    (
        re.compile(r"authentication|api.?key|unauthori[sz]ed|permission.?denied|\b401\b|\b403\b", re.I),
        "The AI provider refused access (API key or permissions). Tell the administrator.",
    ),
    (
        re.compile(r"unavailable|overloaded|\b50[234]\b|connection", re.I),
        "The AI provider is unavailable right now. Try again in a moment.",
    ),
)


def friendly_error(raw: str) -> str:
    """A user-facing message from a raw provider error (which is only logged)."""
    for pattern, message in _ERROR_RULES:
        if pattern.search(raw or ""):
            return message
    return DEFAULT_ERROR


def agent_url(path: str) -> str:
    return f"{getattr(settings, 'AGENT_SERVICE_URL', 'http://127.0.0.1:8508').rstrip('/')}{path}"


def sse_error(thread_id: str, run_id: str, message: str, *, run_started: bool = False) -> str:
    """A valid AG-UI error frame (RUN_STARTED then RUN_ERROR).

    `run_started` avoids reopening a run already announced: an AG-UI client
    accepts a single RUN_STARTED per run id.
    """
    events = []
    if not run_started:
        events.append({"type": "RUN_STARTED", "threadId": thread_id, "runId": run_id})
    events.append({"type": "RUN_ERROR", "message": message, "code": "agent_error"})
    return "".join(f"data: {json.dumps(event)}\n\n" for event in events)


def parse_sse_frame(frame: bytes) -> list[dict]:
    """JSON events carried by one SSE frame."""
    try:
        decoded = frame.decode("utf-8")
    except UnicodeDecodeError:
        logger.warning("Invalid UTF-8 SSE frame ignored.")
        return []
    data_lines = [line[5:].lstrip() for line in decoded.splitlines() if line.startswith("data:")]
    if not data_lines:
        return []
    try:
        event = json.loads("\n".join(data_lines))
    except json.JSONDecodeError:
        return []
    return [event] if isinstance(event, dict) else []


@dataclass
class RunState:
    """Mutable state filled while the SSE stream is consumed."""

    run_started: bool = False
    completed: bool = False
    # HITL pause (exercise 3): terminal in AG-UI terms, not an error.
    interrupted: bool = False
    error_emitted: bool = False
    assistant_chunks: list[str] = field(default_factory=list)

    @property
    def assistant_text(self) -> str:
        return "".join(self.assistant_chunks)

    @property
    def finished(self) -> bool:
        return self.completed or self.interrupted or self.error_emitted


@dataclass
class RunContext:
    """Inputs of one run, after Django injected the identity."""

    payload: dict
    user_id: str
    thread_id: str
    run_id: str
    delegation: str = ""


def allowed_forwarded_props(raw) -> dict:
    """What the client may pass to the agent in `forwardedProps`.

    `ag_ui_langgraph` reads `forwardedProps` to steer the graph (`node_name`,
    `command.goto`...). The client only needs `command.resume` (resuming a
    validation); everything else is dropped and Django sets the identity itself.
    """
    if not isinstance(raw, dict):
        return {}
    command = raw.get("command")
    if isinstance(command, dict) and "resume" in command:
        return {"command": {"resume": command["resume"]}}
    return {}


def prepare_run(*, user, payload: dict) -> RunContext:
    """Validate the RunAgentInput and stamp the server-side identity on it."""
    if not isinstance(payload.get("messages"), list):
        raise ValueError("Invalid RunAgentInput: 'messages' is missing.")
    client_thread = str(payload.get("threadId") or "").strip()
    if not client_thread:
        raise ValueError("threadId is required.")

    # Namespacing by user: the agent's memory is keyed by thread id, so two users
    # sending the same threadId must never share a thread.
    thread_id = f"{user.pk}:{client_thread}"
    enriched = dict(payload)
    enriched["threadId"] = thread_id
    enriched["forwardedProps"] = {
        **allowed_forwarded_props(payload.get("forwardedProps")),
        "user_id": str(user.pk),
    }
    return RunContext(
        payload=enriched,
        user_id=str(user.pk),
        thread_id=thread_id,
        run_id=str(payload.get("runId") or ""),
        delegation=make_delegation(user),
    )


class StreamTracker:
    """Splits the byte stream into SSE frames and updates `RunState`."""

    def __init__(self, state: RunState) -> None:
        self.state = state
        self.buffer = b""

    def _track(self, event: dict) -> None:
        state, kind = self.state, event.get("type")
        if kind == "RUN_STARTED":
            state.run_started = True
        elif kind == "RUN_ERROR":
            state.error_emitted = True
        elif kind == "TEXT_MESSAGE_CONTENT" and isinstance(event.get("delta"), str):
            state.assistant_chunks.append(event["delta"])
        elif kind == "RUN_FINISHED":
            outcome = event.get("outcome")
            if isinstance(outcome, dict) and outcome.get("type") == "interrupt":
                state.interrupted = True
            else:
                state.completed = True

    def _frame_to_emit(self, frame: bytes, delimiter: bytes) -> bytes:
        """The frame as is, except a RUN_ERROR: technical message -> readable one."""
        events = parse_sse_frame(frame)
        for event in events:
            self._track(event)
        errors = [event for event in events if event.get("type") == "RUN_ERROR"]
        if not errors:
            return frame + delimiter
        raw = str(errors[0].get("message") or "")
        logger.warning("RUN_ERROR from agent-service: %s", raw[:500])
        readable = {**errors[0], "message": friendly_error(raw), "code": errors[0].get("code") or "agent_error"}
        return f"data: {json.dumps(readable, ensure_ascii=False)}\n\n".encode("utf-8")

    def feed(self, chunk: bytes) -> list[bytes]:
        """Add a chunk; returns the COMPLETE frames to relay."""
        self.buffer += chunk
        frames: list[bytes] = []
        while True:
            candidates = [
                (pos, size)
                for pos, size in ((self.buffer.find(b"\n\n"), 2), (self.buffer.find(b"\r\n\r\n"), 4))
                if pos >= 0
            ]
            if not candidates:
                break
            position, size = min(candidates)
            frame, delimiter = self.buffer[:position], self.buffer[position : position + size]
            self.buffer = self.buffer[position + size :]
            frames.append(self._frame_to_emit(frame, delimiter))
        return frames

    def flush(self) -> list[bytes]:
        """A last frame not terminated by a blank line."""
        rest, self.buffer = self.buffer, b""
        if not rest.strip():
            return [rest] if rest else []
        return [self._frame_to_emit(rest, b"")]


def _transport_error_frame(exc: Exception, ctx: RunContext, state: RunState) -> bytes:
    """RUN_ERROR frame for a transport failure (call it INSIDE the `except`)."""
    if isinstance(exc, RuntimeError):
        logger.warning("agent-service AG-UI stream error: %s", exc)
        message = "Agent unavailable."
    elif isinstance(exc, httpx.TimeoutException):
        # A timeout is NOT a service outage: say so, or users think the agent is down.
        logger.warning("agent-service AG-UI timeout (thread %s): %s", ctx.thread_id, exc)
        message = "The assistant is taking too long to answer. Try again in a moment."
    else:
        logger.exception("agent-service AG-UI unreachable")
        message = "Agent unreachable."
    state.error_emitted = True
    return sse_error(ctx.thread_id, ctx.run_id, message, run_started=state.run_started).encode("utf-8")


def _incomplete_stream_frame(ctx: RunContext, state: RunState) -> bytes | None:
    """Fallback RUN_ERROR if the stream closed without a terminal event."""
    if state.finished:
        return None
    logger.warning("AG-UI stream closed without a terminal event (thread %s).", ctx.thread_id)
    state.error_emitted = True
    return sse_error(
        ctx.thread_id, ctx.run_id, "Stream interrupted before the end of the run.", run_started=state.run_started
    ).encode("utf-8")


async def stream_run(ctx: RunContext, state: RunState):
    """Async SSE generator: relays agent-service frame by frame and fills `state`.

    Transport failures become valid AG-UI frames: a stream closed without a
    terminal event is turned into a RUN_ERROR (the AG-UI client would otherwise
    complain on every reconnection). A HITL pause is terminal.
    """
    tracker = StreamTracker(state)
    try:
        async for chunk in async_proxy_stream(
            agent_url(AGUI_STREAM_PATH),
            ctx.payload,
            timeout=AGUI_TIMEOUT,
            # Logging only: agent-service never trusts these for authorisation.
            extra_headers={
                "X-User-Id": ctx.user_id,
                "X-Thread-Id": ctx.thread_id,
                "X-Agent-Delegation": ctx.delegation,
            },
        ):
            for frame in tracker.feed(chunk):
                yield frame
        for frame in tracker.flush():
            yield frame
    except Exception as exc:
        yield _transport_error_frame(exc, ctx, state)

    fallback = _incomplete_stream_frame(ctx, state)
    if fallback is not None:
        yield fallback


async def run_to_completion(*, user, text: str, thread: str) -> RunState:
    """Run ONE agent turn and consume the whole stream (no browser involved).

    This is how a client that cannot stream (the mail watcher, a cron job, a
    Slack bot...) uses the agent: same payload, same identity stamping, same
    error handling as the chat. `thread` is chosen by the caller; `prepare_run`
    still prefixes it with the user id.
    """
    import uuid

    payload = {
        "messages": [{"id": str(uuid.uuid4()), "role": "user", "content": text}],
        "threadId": thread,
        "runId": str(uuid.uuid4()),
    }
    ctx = prepare_run(user=user, payload=payload)
    state = RunState()
    async for _frame in stream_run(ctx, state):
        pass
    return state


def run_turn_sync(*, user, text: str, thread: str) -> RunState:
    """Synchronous wrapper for management commands and Celery tasks."""
    import asyncio

    return asyncio.run(run_to_completion(user=user, text=text, thread=thread))
