"""Keep the agent's web requests on the public internet.

Careers pages, job links and application forms come from users and from other websites. Without this
check a link like http://169.254.169.254/... (the cloud server's metadata service) or http://server:4000
would make the worker fetch an internal address and show the answer back as a "job description".
Every request is checked, including each redirect hop.
"""
from __future__ import annotations

import ipaddress
import socket
from functools import lru_cache
from urllib.parse import urlparse

import httpx


class BlockedURL(httpx.RequestError):
    """Raised for non-public addresses. An httpx error, so existing `except httpx.HTTPError` handlers skip it."""


@lru_cache(maxsize=2048)
def _public_host(host: str) -> bool:
    host = host.strip("[]").lower()
    if not host or host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        return False
    if "." not in host and ":" not in host:  # single-word names are internal (Docker services like "server")
        return False
    try:
        infos = socket.getaddrinfo(host, None)
    except (socket.gaierror, UnicodeError):
        return True  # doesn't resolve: the request itself will fail
    for info in infos:
        ip = ipaddress.ip_address(str(info[4][0]).split("%")[0])
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global:  # private, loopback, link-local (metadata), CGNAT, reserved…
            return False
    return True


def is_public_url(url: str) -> bool:
    try:
        u = urlparse(url)
    except ValueError:
        return False
    return u.scheme in ("http", "https") and bool(u.hostname) and _public_host(u.hostname or "")


def check_url(url: str) -> None:
    if not is_public_url(url):
        raise BlockedURL(f"Blocked a non-public address: {urlparse(url).hostname or url[:60]}")


def httpx_hook(request: httpx.Request) -> None:
    """httpx event hook: runs before every request, redirects included."""
    check_url(str(request.url))


def guard_page(page) -> None:
    """Playwright: abort any request (page, frame, script, fetch) to a non-public address."""
    def route(r):
        if is_public_url(r.request.url):
            r.continue_()
        else:
            r.abort("blockedbyclient")

    page.route("**/*", route)
