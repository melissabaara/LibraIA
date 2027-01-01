"""agent-service settings: environment only, no secret in the code."""
import os
from dataclasses import dataclass
from functools import lru_cache

from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    # Branding: keep in sync with Django's PRODUCT_NAME.
    product_name: str
    assistant_name: str
    system_prompt: str
    # LiteLLM model string. Switching provider = switching this value:
    #   ollama_chat/llama3.1 | gemini/gemini-3.5-flash | openrouter/<model>:free
    llm_model: str
    llm_api_key: str | None
    llm_api_base: str | None
    llm_timeout_seconds: float
    max_tokens: int | None
    port: int
    internal_token: str
    mcp_server_url: str
    checkpointer_database_url: str | None


@lru_cache
def get_settings() -> Settings:
    product = os.getenv("PRODUCT_NAME", "LibraIA")
    assistant = os.getenv("ASSISTANT_NAME", "Libra")
    return Settings(
        product_name=product,
        assistant_name=assistant,
        system_prompt=os.getenv("AGENT_SYSTEM_PROMPT")
        or (
            f"You are {assistant}, the AI assistant of {product}. "
            "Answer clearly and concisely, in the language of the user."
        ),
        llm_model=os.getenv("LLM_MODEL") or "ollama_chat/llama3.1",
        llm_api_key=os.getenv("LLM_API_KEY") or None,
        llm_api_base=os.getenv("LLM_API_BASE") or None,
        # Must stay below Django's relay timeout (180 s), or Django cuts the SSE
        # stream before the LLM error can come back.
        llm_timeout_seconds=float(os.getenv("LLM_TIMEOUT_SECONDS", "90")),
        max_tokens=int(v) if (v := os.getenv("AGENT_MAX_TOKENS", "1000")) else None,
        port=int(os.getenv("PORT", "8508")),
        internal_token=os.getenv("INTERNAL_TOKEN", ""),
        mcp_server_url=os.getenv("MCP_SERVER_URL", "http://backend:8500/api/v1/mcp"),
        # Dedicated connection string for LangGraph's checkpoint tables. Empty =
        # InMemorySaver (tests / quick local run); Docker always sets it.
        checkpointer_database_url=os.getenv("CHECKPOINTER_DATABASE_URL") or os.getenv("DATABASE_URL") or None,
    )
