"""Exchange bounded document data with the isolated worker service."""

import os
import socket


def process_document(operation: bytes, data: bytes, max_output: int) -> bytes:
    address = os.environ.get("DOCUMENT_PROCESSOR_SOCKET")
    if not address:
        return b""
    try:
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
            conn.settimeout(65)
            conn.connect(address)
            conn.sendall(operation + len(data).to_bytes(4, "big") + data)
            with conn.makefile("rb") as response:
                header = response.read(4)
                size = int.from_bytes(header, "big")
                if len(header) != 4 or not 0 < size <= max_output:
                    return b""
                result = response.read(size)
                return result if len(result) == size else b""
    except OSError:
        return b""
