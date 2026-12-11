"""Forward Chromium HTTPS connections to validated applicant-tracking hosts."""

import socket
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from select import select
from threading import Thread

from .netguard import BlockedURL, public_addresses

ATS_HOSTS = {
    "greenhouse": {"boards.greenhouse.io", "job-boards.greenhouse.io", "boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io"},
    "lever": {"jobs.lever.co", "jobs.eu.lever.co"},
    "ashby": {"jobs.ashbyhq.com"},
}
# The form pages load their scripts, styles and uploads from the ATS's own other subdomains (e.g.
# job-boards.cdn.greenhouse.io). The browser may reach those too, and nothing else.
ATS_DOMAINS = {
    "greenhouse": ("greenhouse.io",),
    "lever": ("lever.co",),
    "ashby": ("ashbyhq.com", "ashbyprd.com"),
}


def allowed_host(host: str, hosts, domains=()) -> bool:
    return host in hosts or any(host == d or host.endswith("." + d) for d in domains)


@contextmanager
def browser_proxy(hosts, domains=()):
    class ConnectHandler(BaseHTTPRequestHandler):
        timeout = 45

        def do_CONNECT(self):
            host, sep, port = self.path.lower().rpartition(":")
            if not sep or port != "443" or not allowed_host(host, hosts, domains):
                self.send_error(403)
                return
            try:
                addresses = public_addresses(host, 443)
            except BlockedURL:
                self.send_error(403)
                return
            for address in addresses:
                try:
                    upstream = socket.create_connection((address, 443), timeout=8)
                    break
                except OSError:
                    continue
            else:
                self.send_error(502)
                return
            with upstream:
                self.send_response_only(200, "Connection established")
                self.end_headers()
                peers = (self.connection, upstream)
                try:
                    while readable := select(peers, [], [], 45)[0]:
                        for source in readable:
                            data = source.recv(65536)
                            if not data:
                                return
                            peers[1 if source is self.connection else 0].sendall(data)
                except OSError:
                    return

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(("127.0.0.1", 0), ConnectHandler) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            thread.join()
