import socket
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

import httpx

from shadow.netguard import BlockedURL, PublicTransport, public_addresses
from worker.document_extract import word_text


def dns_result(address, family=socket.AF_INET):
    return (family, socket.SOCK_STREAM, socket.IPPROTO_TCP, "", (address, 443))


class SecurityTests(unittest.TestCase):
    def test_all_resolved_addresses_must_be_public(self):
        with patch("socket.getaddrinfo", return_value=[dns_result("8.8.8.8"), dns_result("10.0.0.2")]):
            with self.assertRaises(BlockedURL):
                public_addresses("example.com", 443)

    def test_https_transport_keeps_original_http_and_tls_identity(self):
        request = httpx.Request("GET", "https://example.com/jobs")
        with patch("socket.getaddrinfo", return_value=[dns_result("8.8.8.8")]) as resolve:
            with patch.object(httpx.HTTPTransport, "handle_request", return_value=httpx.Response(200)) as send:
                with PublicTransport() as transport:
                    self.assertEqual(transport.handle_request(request).status_code, 200)
        resolve.assert_called_once()
        pinned = send.call_args.args[0]
        self.assertEqual(pinned.url.host, "8.8.8.8")
        self.assertEqual(pinned.headers["Host"], "example.com")
        self.assertEqual(pinned.extensions["sni_hostname"], "example.com")

    def test_word_parser_reads_normal_resume_text(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "resume.docx"
            with ZipFile(path, "w") as archive:
                archive.writestr("word/document.xml", "<w:p><w:t>Example resume</w:t></w:p>")
            self.assertEqual(word_text(path), "Example resume\n")


if __name__ == "__main__":
    unittest.main()
