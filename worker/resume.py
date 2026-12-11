"""Read an uploaded resume and turn it into: form details, screening answers, job profiles and LaTeX.

Nothing is saved here; the app shows the result for the person to check and edit first."""
from __future__ import annotations

import io
import re
import zipfile
from concurrent.futures import ThreadPoolExecutor

SCREENING_QUESTIONS = [
    "Total years of experience",
    "Highest qualification",
    "College / university",
    "Graduation year",
    "Key skills",
    "Current CTC",
    "Expected CTC",
    "Notice period",
    "Willing to relocate?",
    "Tell us about yourself",
    "Why are you a good fit for this role?",
]

EXTRACT_SYSTEM = ("You read resumes and extract facts. Use only what the resume says. When something isn't in "
                  "the resume, return an empty string; the candidate fills it in. Never guess salaries, notice "
                  "periods or relocation.")

LATEX_TEMPLATE = r"""\documentclass[10pt]{article}
\usepackage[a4paper,margin=0.6in]{geometry}
\usepackage[hidelinks]{hyperref}
\usepackage{enumitem}
\usepackage{titlesec}
\setlist[itemize]{leftmargin=1.2em,itemsep=1pt,topsep=2pt}
\titleformat{\section}{\large\bfseries}{}{0pt}{}[\titlerule]
\titlespacing*{\section}{0pt}{8pt}{4pt}
\pagestyle{empty}
\begin{document}
% header, then sections such as Education, Experience, Projects, Skills, Achievements
\end{document}"""


def extract_text(filename: str, data: bytes) -> str:
    name = filename.lower()
    if name.endswith(".pdf"):
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(data))
        text = "\n".join((p.extract_text() or "") for p in reader.pages)
        links = []
        for p in reader.pages:  # LinkedIn/GitHub are often only in link annotations
            for a in p.get("/Annots") or []:
                uri = (a.get_object().get("/A") or {}).get("/URI")
                if uri:
                    links.append(str(uri))
        return text + ("\n\nLinks in the PDF:\n" + "\n".join(dict.fromkeys(links)) if links else "")
    if name.endswith(".docx"):
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            xml = z.read("word/document.xml").decode("utf-8", "replace")
        xml = re.sub(r"</w:p>", "\n", xml)
        return re.sub(r"<[^>]+>", "", xml)
    return data.decode("utf-8", "replace")


def parse_resume(llm, filename: str, data: bytes) -> dict:
    try:
        text = extract_text(filename, data).strip()
    except Exception:
        raise ValueError("Couldn't open that file. Try exporting it again as PDF, or upload the .docx or .tex.") from None
    if len(text) < 80:
        raise ValueError("Couldn't read text from that file. If it's a scanned image, upload a text PDF, .docx or .tex.")
    is_tex = filename.lower().endswith(".tex")

    # The two AI requests don't depend on each other, so they run at the same time (about half the wait).
    pool = ThreadPoolExecutor(max_workers=2)
    info_job = pool.submit(llm.json, EXTRACT_SYSTEM, f"""Resume ({'LaTeX source' if is_tex else 'extracted text'}):
{text[:20000]}

Return JSON:
{{"candidate": {{"first_name": "", "last_name": "", "email": "", "phone": "", "location": "", "linkedin": "",
                "github": "", "portfolio": "", "current_company": "", "years_experience": ""}},
  "answers": {{{", ".join(f'"{q}": ""' for q in SCREENING_QUESTIONS)}}},
  "skills": ["..."],
  "profiles": [{{"name": "<job profile this resume suits, e.g. Data Analyst>",
                 "title_keywords": ["lowercase words/phrases found in matching job titles"]}}],
  "summary": "<one sentence about the candidate>"}}
For "current_company" use the current employer, or the college if a student. "profiles": 1-5 realistic profiles.
"Tell us about yourself" and "Why are you a good fit": 2-3 first-person sentences built only from resume facts.""",
                    6000)
    latex_job = None if is_tex else pool.submit(
        llm.text,
        "You convert resumes to clean LaTeX. Keep every fact exactly; add nothing. Escape &, %, $, #, _ in text.",
        f"Fill this template with the resume below. Return only the complete .tex file.\n\nTEMPLATE:\n{LATEX_TEMPLATE}"
        f"\n\nRESUME:\n{text[:20000]}", 16000)
    try:
        info = info_job.result()
        latex = text if latex_job is None else latex_job.result()
    finally:
        pool.shutdown(wait=False, cancel_futures=True)
    fence = re.search(r"```(?:latex|tex)?\s*(.*?)```", latex, re.S)
    if fence:
        latex = fence.group(1).strip()

    return {
        "filename": filename,
        "candidate": {k: str(v) for k, v in (info.get("candidate") or {}).items() if v not in (None, "")},
        "answers": {q: str((info.get("answers") or {}).get(q) or "") for q in SCREENING_QUESTIONS},
        "skills": info.get("skills") or [],
        "profiles": [p for p in (info.get("profiles") or []) if p.get("name")][:5],
        "summary": info.get("summary", ""),
        "latex": latex,
        "latexGenerated": not is_tex,
    }
