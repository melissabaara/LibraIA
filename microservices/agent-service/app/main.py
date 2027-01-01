"""agent-service: FastAPI + LangGraph, streams AG-UI events over SSE.

Only Django calls this service (it holds the `X-Internal-Token`); browsers never do.
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI

from app.agent import build_agent
from app.checkpoint import build_checkpointer
from app.config import Settings, get_settings
from app.delegation import DelegationMiddleware
from app.internal_auth import verify_internal_token
from app.llm import build_llm
from app.title import router as title_router

logger = logging.getLogger(__name__)


def _build_agui_agent(settings: Settings, graph):
    from copilotkit import LangGraphAGUIAgent

    return LangGraphAGUIAgent(
        name="default",
        description=f"{settings.assistant_name} ({settings.product_name})",
        graph=graph,
        # Standard AG-UI HITL: the pause is described in `RUN_FINISHED.outcome`
        # (read by CopilotKit's `useInterrupt`). Used from exercise 3.
        emit_interrupt_outcome=True,
        enable_legacy_on_interrupt_event=False,
    )


class _AgentHolder:
    """The real AG-UI agent, built at startup once the checkpointer is connected."""

    def __init__(self) -> None:
        self.agent = None


class _LazyAgent:
    """Route-level agent proxy: `clone()` resolves to the started agent per request.

    `add_langgraph_fastapi_endpoint` clones the agent on every request; without
    this indirection the graph (and its Postgres checkpointer) would have to be
    built at import time, outside the running event loop.
    """

    name = "default"

    def __init__(self, holder: _AgentHolder, settings: Settings) -> None:
        self._holder = holder
        self.description = f"{settings.assistant_name} ({settings.product_name})"

    def clone(self):
        if self._holder.agent is None:
            raise RuntimeError("agent-service is not started")
        return self._holder.agent.clone()


def _mount_routes(app: FastAPI, settings: Settings, agent) -> None:
    from ag_ui_langgraph import add_langgraph_fastapi_endpoint

    # Sub-application: every route requires the internal token.
    agui_app = FastAPI(dependencies=[Depends(verify_internal_token)])
    add_langgraph_fastapi_endpoint(
        app=agui_app,
        agent=agent,
        path="/stream",
    )

    # Root middleware: wraps the mounted `/api/v1/agui` sub-application too, so
    # the SSE request's delegation header reaches the tools' ContextVar.
    app.add_middleware(DelegationMiddleware)

    @app.get("/health", tags=["ops"])
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": "agent-service"}

    app.include_router(title_router)
    app.mount("/api/v1/agui", agui_app)


def create_app(graph=None) -> FastAPI:
    """Build the app. `graph` is injectable so tests can use a fake model."""
    settings = get_settings()
    title = f"{settings.product_name} - Agent Service"

    if graph is not None:
        # Tests and embedded use: no lifespan/checkpointer setup needed.
        app = FastAPI(title=title, version="0.1.0")
        _mount_routes(app, settings, _build_agui_agent(settings, graph))
        return app

    holder = _AgentHolder()

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        async with build_checkpointer(settings) as checkpointer:
            built = build_agent(settings, build_llm(settings), checkpointer=checkpointer)
            holder.agent = _build_agui_agent(settings, built)
            try:
                yield
            finally:
                holder.agent = None

    app = FastAPI(title=title, version="0.1.0", lifespan=lifespan)
    _mount_routes(app, settings, _LazyAgent(holder, settings))
    return app


app = create_app()
