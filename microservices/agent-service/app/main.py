"""agent-service: FastAPI + LangGraph, streams AG-UI events over SSE.

Only Django calls this service (it holds the `X-Internal-Token`); browsers never do.
"""
from __future__ import annotations

import logging

from fastapi import Depends, FastAPI

from app.agent import build_agent
from app.config import get_settings
from app.delegation import DelegationMiddleware
from app.internal_auth import verify_internal_token
from app.llm import build_llm

logger = logging.getLogger(__name__)


def create_app(graph=None) -> FastAPI:
    """Build the app. `graph` is injectable so tests can use a fake model."""
    from ag_ui_langgraph import add_langgraph_fastapi_endpoint
    from copilotkit import LangGraphAGUIAgent

    settings = get_settings()
    graph = graph if graph is not None else build_agent(settings, build_llm(settings))

    # Sub-application: every route requires the internal token.
    agui_app = FastAPI(dependencies=[Depends(verify_internal_token)])
    add_langgraph_fastapi_endpoint(
        app=agui_app,
        agent=LangGraphAGUIAgent(
            name="default",
            description=f"{settings.assistant_name} ({settings.product_name})",
            graph=graph,
            # Standard AG-UI HITL: the pause is described in `RUN_FINISHED.outcome`
            # (read by CopilotKit's `useInterrupt`). Used from exercise 3.
            emit_interrupt_outcome=True,
            enable_legacy_on_interrupt_event=False,
        ),
        path="/stream",
    )

    app = FastAPI(title=f"{settings.product_name} - Agent Service", version="0.1.0")
    # Root middleware: wraps the mounted `/api/v1/agui` sub-application too, so
    # the SSE request's delegation header reaches the tools' ContextVar.
    app.add_middleware(DelegationMiddleware)

    @app.get("/health", tags=["ops"])
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": "agent-service"}

    app.mount("/api/v1/agui", agui_app)
    return app


app = create_app()
