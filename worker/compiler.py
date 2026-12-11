"""Compile each resume in a temporary directory inside the isolated container."""

import os
import resource
import socketserver
import subprocess
import sys
import tempfile
from pathlib import Path

SOCKET_PATH = Path("/compiler/compiler.sock")
MAX_SOURCE = 1024 * 1024
MAX_PDF = 10 * 1024 * 1024
MAX_TEXT = 128 * 1024


def compile_source(source):
    with tempfile.TemporaryDirectory() as workdir:
        workdir = Path(workdir)
        (workdir / "resume.tex").write_bytes(source)
        env = {"PATH": "/usr/bin:/bin", "HOME": str(workdir), "openin_any": "p", "openout_any": "p"}
        # No -halt-on-error: AI-written resumes often have small slips (e.g. \vert outside math) that TeX
        # recovers from in nonstopmode, and the PDF is still fine. The time limit bounds a broken file.
        for _ in range(2):
            subprocess.run(
                ["pdflatex", "-no-shell-escape", "-interaction=nonstopmode", "resume.tex"],
                cwd=workdir, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=25,
            )
        pdf = workdir / "resume.pdf"
        if not pdf.is_file() or pdf.is_symlink() or pdf.stat().st_size > MAX_PDF:
            return b""
        return pdf.read_bytes()


def extract_text(operation, source):
    with tempfile.TemporaryDirectory() as workdir:
        workdir = Path(workdir)
        (workdir / "resume").write_bytes(source)
        run = subprocess.run(
            [sys.executable, "-I", "/app/document_extract.py", operation.decode("ascii"), "resume"],
            cwd=workdir, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=20,
        )
        result = workdir / "text"
        if run.returncode or not result.is_file() or result.is_symlink() or result.stat().st_size > MAX_TEXT:
            return b""
        return result.read_bytes()


class CompileRequest(socketserver.StreamRequestHandler):
    timeout = 5

    def handle(self):
        operation = self.rfile.read(1)
        if operation not in (b"T", b"P", b"W"):
            return
        length = self.rfile.read(4)
        size = int.from_bytes(length, "big")
        if len(length) != 4 or not 0 < size <= (MAX_SOURCE if operation == b"T" else MAX_PDF):
            return
        source = self.rfile.read(size)
        if len(source) != size:
            return
        try:
            data = compile_source(source) if operation == b"T" else extract_text(operation, source)
        except (OSError, subprocess.TimeoutExpired):
            data = b""
        self.wfile.write(len(data).to_bytes(4, "big"))
        self.wfile.write(data)


if __name__ == "__main__":
    resource.setrlimit(resource.RLIMIT_FSIZE, (MAX_PDF, MAX_PDF))
    SOCKET_PATH.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(SOCKET_PATH), CompileRequest) as server:
        os.chmod(SOCKET_PATH, 0o666)
        server.serve_forever()
