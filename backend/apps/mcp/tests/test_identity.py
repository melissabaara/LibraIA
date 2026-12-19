"""Who the MCP server believes: X-Internal-Token and the signed delegation token.

`user_from_context` is the only source of identity for the tools: it must fail
closed on a missing/empty internal token, a wrong token, a missing/forged/expired
delegation token, or an unknown/inactive user.
"""
import time
import uuid
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from django.core import signing

from apps.mcp import server

pytestmark = pytest.mark.django_db
INTERNAL = "internal-token-for-tests"


@pytest.fixture(autouse=True)
def mcp_settings(settings):
    settings.INTERNAL_TOKEN = INTERNAL


def token_for(user):
    return signing.dumps({"u": str(user.pk)}, salt=server.DELEGATION_SALT)


def ctx(headers):
    return SimpleNamespace(headers=headers)


class TestRequestHeader:
    def test_is_case_insensitive_and_empty_when_missing(self):
        context = ctx({"X-Internal-Token": "abc", "X-Agent-Delegation": "xyz"})
        assert server.request_header(context, "x-internal-token") == "abc"
        assert server.request_header(context, "X-AGENT-DELEGATION") == "xyz"
        assert server.request_header(context, "X-Missing") == ""
        assert server.request_header(ctx(None), "x-internal-token") == ""


class TestInternalToken:
    def test_accepts_the_configured_token(self, settings):
        settings.INTERNAL_TOKEN = "secret-internal"
        server.require_internal(ctx({"x-internal-token": "secret-internal"}))

    def test_refuses_missing_or_wrong_token(self, settings):
        settings.INTERNAL_TOKEN = "secret-internal"
        with pytest.raises(PermissionError):
            server.require_internal(ctx({}))
        with pytest.raises(PermissionError):
            server.require_internal(ctx({"x-internal-token": "wrong"}))

    def test_fails_closed_when_no_token_is_configured(self, settings):
        settings.INTERNAL_TOKEN = ""
        with pytest.raises(PermissionError):
            server.require_internal(ctx({"x-internal-token": ""}))
        settings.INTERNAL_TOKEN = "   "
        with pytest.raises(PermissionError):
            server.require_internal(ctx({"x-internal-token": "   "}))


class TestDelegation:
    def test_valid_token_returns_the_user(self, bob):
        context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": token_for(bob)})
        assert server.user_from_context(context) == bob

    def test_headers_are_matched_case_insensitively(self, bob):
        context = ctx({"X-Internal-Token": INTERNAL, "X-Agent-Delegation": token_for(bob)})
        assert server.user_from_context(context) == bob

    def test_missing_or_garbage_token_is_refused(self, bob):
        for value in (None, "", "garbage", "a.b.c"):
            headers = {"x-internal-token": INTERNAL}
            if value is not None:
                headers["x-agent-delegation"] = value
            with pytest.raises(PermissionError):
                server.user_from_context(ctx(headers))

    def test_token_signed_with_another_key_or_salt_is_refused(self, bob):
        other_key = signing.dumps({"u": str(bob.pk)}, salt=server.DELEGATION_SALT, key="attacker-secret-key")
        other_salt = signing.dumps({"u": str(bob.pk)}, salt="another-purpose")
        for token in (other_key, other_salt):
            context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": token})
            with pytest.raises(PermissionError):
                server.user_from_context(context)

    def test_expired_token_is_refused(self, bob):
        with patch("django.core.signing.time.time", return_value=time.time() - server.DELEGATION_MAX_AGE - 1):
            old = signing.dumps({"u": str(bob.pk)}, salt=server.DELEGATION_SALT)
        context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": old})
        with pytest.raises(PermissionError):
            server.user_from_context(context)

    def test_token_for_an_unknown_or_invalid_user_is_refused(self):
        for user_id in (str(uuid.uuid4()), "not-a-uuid", ""):
            token = signing.dumps({"u": user_id}, salt=server.DELEGATION_SALT)
            context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": token})
            with pytest.raises(PermissionError):
                server.user_from_context(context)

    def test_token_without_user_or_with_a_non_dict_payload_is_refused(self):
        for payload in ({"x": 1}, ["not", "a", "dict"]):
            token = signing.dumps(payload, salt=server.DELEGATION_SALT)
            context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": token})
            with pytest.raises(PermissionError):
                server.user_from_context(context)

    def test_inactive_user_is_refused(self, bob):
        bob.is_active = False
        bob.save(update_fields=["is_active"])
        context = ctx({"x-internal-token": INTERNAL, "x-agent-delegation": token_for(bob)})
        with pytest.raises(PermissionError):
            server.user_from_context(context)

    def test_valid_delegation_without_the_right_internal_token_is_refused(self, bob, settings):
        settings.INTERNAL_TOKEN = "secret-internal"
        headers = {"x-agent-delegation": token_for(bob)}
        with pytest.raises(PermissionError):
            server.user_from_context(ctx(headers))
        headers["x-internal-token"] = "wrong"
        with pytest.raises(PermissionError):
            server.user_from_context(ctx(headers))
