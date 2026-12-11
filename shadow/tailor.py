"""Tailor a LaTeX resume to one job description and compile it to PDF."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

from .config import OUTPUT_DIR, resume_text
from .document_service import process_document

SYSTEM = """You tailor LaTeX resumes to a specific job description.
Hard rules:
- Never invent experience, employers, titles, dates, degrees, metrics or skills the candidate does not have.
- You MAY: reorder sections and bullets, rephrase bullets to use the JD's vocabulary for things the candidate
  actually did, move the most relevant projects/skills up, trim less relevant bullets, and adjust the summary line.
- Keep everything before \\begin{document} byte-for-byte identical. Keep all custom macros working.
- Keep it to the same length as the original (one page if the original is one page).
- Output must compile with pdflatex. Escape special characters (&, %, $, #, _) in text."""


def safe_name(s: str) -> str:
    return re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_")[:60]


def tailor(llm, job: dict, profile: dict, candidate: dict, out_root: Path | None = None) -> Path:
    original = resume_text(profile)
    prompt = f"""JOB: {job['title']} at {job['company']} ({job.get('location','')})
JOB DESCRIPTION:
{(job.get('description') or '')[:12000]}

ORIGINAL RESUME (LaTeX):
{original}

Return a JSON object:
{{"latex": "<the full tailored .tex file>",
  "changes": ["short list of what you changed"],
  "cover_note": "<120-180 word cover letter in first person, specific to this role, no clichés, only true claims>"}}"""
    data = llm.json(SYSTEM, prompt, max_tokens=32000)
    tex = data["latex"]

    # Enforce: preamble unchanged.
    marker = "\\begin{document}"
    if marker in original and marker in tex:
        tex = original.split(marker, 1)[0] + marker + tex.split(marker, 1)[1]

    out = (out_root or OUTPUT_DIR) / safe_name(f"{job['company']}_{job['title']}_{job['id'].split(':')[-1]}")
    out.mkdir(parents=True, exist_ok=True)
    name = safe_name(f"{candidate.get('first_name','')}_{candidate.get('last_name','')}_Resume") or "Resume"
    tex_path = out / f"{name}.tex"
    tex_path.write_text(tex, encoding="utf-8")
    # Copy any local files the resume includes (images, .cls, .sty) so it compiles.
    if profile.get("resume_path") and Path(profile["resume_path"]).exists():
        for f in Path(profile["resume_path"]).parent.iterdir():
            if f.suffix.lower() in {".cls", ".sty", ".png", ".jpg", ".jpeg", ".pdf"} and not (out / f.name).exists():
                shutil.copy(f, out / f.name)
    (out / "changes.txt").write_text("\n".join(f"- {c}" for c in data.get("changes", [])), encoding="utf-8")
    (out / "cover_letter.txt").write_text(data.get("cover_note", ""), encoding="utf-8")
    compile_pdf(tex_path)
    return out


class UnsafeLatex(ValueError):
    """The .tex tries to read files, run code or hide commands, so it isn't compiled."""


# Reject unwanted TeX features before handing the source to the isolated compiler.
_FORBIDDEN = re.compile(
    r"\\(?:openin|openout|read|readline|write|immediate|newread|newwrite|closein|closeout|catcode|csname|"
    r"scantokens|everyeof|directlua|latelua|luaexec|lua|ShellEscape|write18|primitive|pdfprimitive|"
    r"pdffiledump|pdffilesize|pdfmdfivesum|filemoddate|filesize|InputIfFileExists|IfFileExists|"
    r"lstinputlisting|verbatiminput|VerbatimInput|includepdf|filecontents|embedfile|attachfile|textattachfile)"
    r"(?![A-Za-z])"
    r"|\\(?:href|url)\s*\{\s*file:"
)
_FILE_ARG = re.compile(r"\\(input|include|includegraphics|includeonly|usepackage|RequirePackage|documentclass|"
                       r"LoadClass|bibliography|addbibresource)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}")
_PLAIN_INPUT = re.compile(r"\\(input|include)(?![A-Za-z])\s*([^\s{\\][^\s\\]*)")


def check_latex(tex: str) -> None:
    """Raise UnsafeLatex if the source could read files outside its folder or run code."""
    if "^^" in tex:
        raise UnsafeLatex("This resume uses ^^ character codes, which aren't allowed. Remove them and try again.")
    m = _FORBIDDEN.search(tex)
    if m:
        raise UnsafeLatex(f"This resume uses {m.group(0).strip()}, which isn't allowed (it can read files or run code). "
                          "Remove it from the LaTeX and try again.")
    for cmd, arg in _FILE_ARG.findall(tex) + _PLAIN_INPUT.findall(tex):
        for part in arg.split(","):
            part = part.strip()
            if part.startswith(("/", "~", "\\")) or ".." in part or ":" in part or "proc" in part.lower():
                raise UnsafeLatex(f"\\{cmd}{{{part}}} points outside the resume's folder, which isn't allowed.")


def compile_pdf(tex_path: Path) -> Path | None:
    source = tex_path.read_bytes()
    check_latex(source.decode("utf-8"))
    if len(source) > 1024 * 1024:
        return None
    content = process_document(b"T", source, 10 * 1024 * 1024)
    if not content.startswith(b"%PDF-"):
        return None
    pdf = tex_path.with_suffix(".pdf")
    pdf.write_bytes(content)
    return pdf
