"""Every MCP tool call is logged with the authenticated user id."""
import json
import logging
import uuid
from types import SimpleNamespace

import pytest
from django.core import signing

from apps.mcp import server

pytestmark = pytest.mark.django_db
INTERNAL = "internal-token-for-tests"
LOGGER = "apps.mcp.server"


@pytest.fixture(autouse=True)
def mcp_settings(settings):
    settings.INTERNAL_TOKEN = INTERNAL


def ctx_for(user=None):
    headers = {"x-internal-token": INTERNAL}
    if user is not None:
        headers["x-agent-delegation"] = signing.dumps({"u": str(user.pk)}, salt=server.DELEGATION_SALT)
    return SimpleNamespace(headers=headers)


def messages(caplog):
    return [record.getMessage() for record in caplog.records if record.name == LOGGER]


def test_a_successful_tool_call_is_logged_with_the_user_id(caplog, reader):
    with caplog.at_level(logging.INFO, logger=LOGGER):
        server.search_books(ctx_for(reader), query="python")

    assert messages(caplog) == [f"mcp tool=search_books user_id={reader.pk} outcome=ok"]


def test_a_refusal_is_logged_with_its_code(caplog, reader):
    with caplog.at_level(logging.INFO, logger=LOGGER):
        json.loads(server.borrow_book(ctx_for(reader), str(uuid.uuid4())))

    assert messages(caplog) == [f"mcp tool=borrow_book user_id={reader.pk} outcome=refused:book_not_found"]


def test_write_tools_are_logged_with_the_caller_id(caplog, reader, library_admin):
    with caplog.at_level(logging.INFO, logger=LOGGER):
        server.borrow_book(ctx_for(reader), str(uuid.uuid4()))
        server.create_book(ctx_for(library_admin), title="Clean Code", author="R. Martin")

    assert messages(caplog) == [
        f"mcp tool=borrow_book user_id={reader.pk} outcome=refused:book_not_found",
        f"mcp tool=create_book user_id={library_admin.pk} outcome=ok",
    ]


def test_an_unauthenticated_call_is_logged_without_a_user(caplog, reader):
    with caplog.at_level(logging.INFO, logger=LOGGER):
        with pytest.raises(PermissionError):
            server.search_books(ctx_for(None))

    assert messages(caplog) == ["mcp tool=search_books user_id=- outcome=unauthorized"]


def test_an_unexpected_error_is_logged_with_the_user_id(caplog, reader, monkeypatch):
    def boom(query="", only_available=False):
        raise RuntimeError("boom")

    monkeypatch.setattr(server.library, "search_books", boom)
    with caplog.at_level(logging.INFO, logger=LOGGER):
        with pytest.raises(RuntimeError):
            server.search_books(ctx_for(reader))

    assert messages(caplog) == [f"mcp tool=search_books user_id={reader.pk} outcome=error"]
