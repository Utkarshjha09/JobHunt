"""Extract a bounded text preview for the resume onboarding flow."""

import re
import sys
from itertools import islice
from pathlib import Path
from zipfile import ZipFile

MAX_TEXT = 25_000
MAX_XML = 4 * 1024 * 1024


def pdf_text(path):
    from pypdf import PdfReader

    parts, links, remaining = [], {}, MAX_TEXT
    for page in islice(PdfReader(path).pages, 30):
        text = (page.extract_text() or "")[:remaining]
        parts.append(text)
        remaining -= len(text)
        for annotation in islice(page.get("/Annots") or (), 100):
            uri = (annotation.get_object().get("/A") or {}).get("/URI")
            if uri and len(links) < 30:
                links.setdefault(str(uri)[:500], None)
        if not remaining:
            break
    if links:
        parts.extend(["Links in the PDF:", *links])
    return "\n".join(parts)


def word_text(path):
    with ZipFile(path) as archive:
        with archive.open("word/document.xml") as document:
            data = document.read(MAX_XML + 1)
    if len(data) > MAX_XML:
        return ""
    xml = data.decode("utf-8", "replace").replace("</w:p>", "\n")
    return re.sub(r"<[^>]+>", "", xml)


if __name__ == "__main__":
    operation, path = sys.argv[1:]
    text = pdf_text(path) if operation == "P" else word_text(path)
    Path("text").write_bytes(text[:MAX_TEXT].encode("utf-8"))
