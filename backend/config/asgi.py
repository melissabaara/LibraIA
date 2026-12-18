"""ASGI entrypoint: Django runs natively under ASGI (uvicorn), inside a small Starlette app.

Why Starlette around Django?
- Static files. Under ASGI, Django serves NO static file by itself (`runserver` does, uvicorn
  does not, even with DEBUG=True): the admin would load without its CSS and JavaScript.
  `collectstatic` copies them into STATIC_ROOT and Starlette serves that folder under
  STATIC_URL (the ASGI equivalent of WhiteNoise, no extra dependency).
- Exercise 1 mounts the MCP server here, next to Django (see apps/mcp/server_example.py).

Streaming relays (the chat gateway) MUST be async views: under ASGI, Django consumes a
synchronous generator entirely before sending a byte.
"""
import os
from urllib.parse import urlparse

os.environ.setdefault("DJANGO_SETTINGS_MODULE", os.getenv("DJANGO_SETTINGS_MODULE", "config.settings.prod"))

from django.core.asgi import get_asgi_application  # noqa: E402

# Must come before any model import: it builds the app registry.
django_application = get_asgi_application()

from django.conf import settings  # noqa: E402
from mcp.server.transport_security import TransportSecuritySettings  # noqa: E402
from starlette.applications import Starlette  # noqa: E402
from starlette.routing import Mount  # noqa: E402
from starlette.staticfiles import StaticFiles  # noqa: E402

from apps.mcp.server import mcp_server  # noqa: E402

static_prefix = urlparse(settings.STATIC_URL).path.rstrip("/") or "/static"

# Stateless Streamable HTTP: one tool call = one request. Internal service only,
# but keep the SDK's DNS-rebinding check and allow the service names used in Docker.
mcp_application = mcp_server.streamable_http_app(
    streamable_http_path="/api/v1/mcp",
    stateless_http=True,
    json_response=True,
    transport_security=TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=["backend:*", "localhost:*", "127.0.0.1:*"],
        allowed_origins=["http://backend:*", "http://localhost:*", "http://127.0.0.1:*"],
    ),
)

application = Starlette(
    debug=settings.DEBUG,
    routes=[
        # MCP routes must come before Django's catch-all route.
        *mcp_application.router.routes,
        # check_dir=False: the app starts even before the first `collectstatic` (files then 404).
        Mount(static_prefix, app=StaticFiles(directory=settings.STATIC_ROOT, check_dir=False), name="static"),
        Mount("/", app=django_application),
    ],
    lifespan=lambda _app: mcp_server.session_manager.run(),
)
