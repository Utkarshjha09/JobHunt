"""Resolve untrusted destinations once and connect only to checked addresses."""
from __future__ import annotations

import ipaddress
import socket
from time import monotonic

import httpx


class BlockedURL(httpx.RequestError):
    """A worker request attempted to cross its public-internet boundary."""


def public_addresses(host: str, port: int) -> tuple[str, ...]:
    host = host.rstrip(".").lower()
    if not host or host.endswith((".localhost", ".local", ".internal")) or ("." not in host and ":" not in host):
        raise BlockedURL("The destination is not public.")
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as exc:
        raise BlockedURL("The public destination did not resolve.") from exc
    addresses = []
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if isinstance(ip, ipaddress.IPv6Address):
            if ip.ipv4_mapped is not None:
                ip = ip.ipv4_mapped
            elif ip.is_site_local or ip.sixtofour or ip.teredo or ip in ipaddress.ip_network("64:ff9b::/96"):
                raise BlockedURL("The destination is not public.")
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise BlockedURL("The destination is not public.")
        addresses.append(str(ip))
    if not addresses:
        raise BlockedURL("The public destination did not resolve.")
    return tuple(dict.fromkeys(addresses))


class BoundedBody(httpx.SyncByteStream):
    def __init__(self, stream):
        self.stream = stream

    def __iter__(self):
        size, deadline = 0, monotonic() + 30
        for chunk in self.stream:
            size += len(chunk)
            if size > 8 * 1024 * 1024 or monotonic() > deadline:
                raise BlockedURL("The discovery response exceeded the size or time limit.")
            yield chunk

    def close(self):
        self.stream.close()


class PublicTransport(httpx.HTTPTransport):
    def __init__(self):
        # Pools are keyed by the pinned IP. Disable reuse across different TLS hostnames.
        super().__init__(trust_env=False, limits=httpx.Limits(max_keepalive_connections=0))

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        url = request.url
        if url.scheme not in ("http", "https") or url.username or url.password:
            raise BlockedURL("Use an HTTP or HTTPS address without embedded credentials.")
        port = 443 if url.scheme == "https" else 80
        if url.port is not None and url.port != port:
            raise BlockedURL("Use the default HTTP or HTTPS port.")
        last_error = None
        request.headers["Accept-Encoding"] = "identity"
        for ip in public_addresses(url.raw_host.decode("ascii"), port):
            pinned = httpx.Request(
                request.method, url.copy_with(host=ip), headers=request.headers, stream=request.stream,
                extensions={**request.extensions, "sni_hostname": url.raw_host.decode("ascii")},
            )
            try:
                response = super().handle_request(pinned)
            except (httpx.ConnectError, httpx.ConnectTimeout) as exc:
                last_error = exc
                continue
            if response.headers.get("Content-Encoding", "identity").lower() != "identity":
                response.close()
                raise BlockedURL("The discovery server returned an unsupported encoding.")
            response.stream = BoundedBody(response.stream)
            return response
        raise last_error
