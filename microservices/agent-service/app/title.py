"""Short conversation title from the first user message.

Called by Django's Celery task over the internal network (`X-Internal-Token`):
the backend has no LLM configuration, agent-service owns it.
"""
from __future__ import annotations

import logging
import re

from fastapi import APIRouter, Depends, HTTPException
from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from app.config import get_settings
from app.internal_auth import verify_internal_token
from app.llm import build_llm

logger = logging.getLogger(__name__)

TITLE_MAX_LENGTH = 120

router = APIRouter(dependencies=[Depends(verify_internal_token)])


class TitleRequest(BaseModel):
    message: str


SYSTEM_PROMPT = (
    "You name chat conversations. Reply with ONLY a short title (2 to 6 words) "
    "in the same language as the user's message, without quotes or final punctuation."
)


def clean_title(raw: str) -> str:
    text = (raw or "").strip()
    text = re.sub(r"^(title\s*:\s*)", "", text, flags=re.IGNORECASE)
    text = text.strip("\"'`“”‘’ \n\r\t")
    text = " ".join(text.split())
    return text[:TITLE_MAX_LENGTH].strip()


@router.post("/internal/title")
async def generate_title(payload: TitleRequest) -> dict[str, str]:
    message = payload.message.strip()
    if not message:
        raise HTTPException(status_code=422, detail="message is required")

    settings = get_settings()
    try:
        llm = build_llm(settings)
        response = await llm.ainvoke(
            [
                SystemMessage(content=SYSTEM_PROMPT),
                HumanMessage(content=message[:4000]),
            ]
        )
    except Exception as exc:  # provider error: Django falls back to the first 8 words
        logger.warning("Title generation failed: %s", exc)
        raise HTTPException(status_code=502, detail="Title generation failed") from exc

    content = response.content
    if not isinstance(content, str):
        content = "".join(str(part) for part in content) if isinstance(content, list) else str(content)
    title = clean_title(content)
    if not title:
        raise HTTPException(status_code=502, detail="Empty title")
    return {"title": title}
