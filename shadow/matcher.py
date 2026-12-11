"""Score each job against each of your resumes."""
from __future__ import annotations

import re

from .config import resume_text

SYSTEM = (
    "You are a careful technical recruiter. You compare one job description against a candidate's "
    "resumes (given as LaTeX source) and judge fit honestly. Do not inflate scores."
)


def keyword_profile(title: str, profiles: list[dict]) -> list[dict]:
    """Cheap first pass on the title so we only spend LLM calls on plausible roles."""
    t = title.lower()
    return [p for p in profiles if any(re.search(rf"\b{re.escape(k.lower())}\b", t) for k in p.get("title_keywords", []))]


INDIA_CITIES = ["bengaluru", "bangalore", "hyderabad", "pune", "mumbai", "chennai", "delhi", "gurugram", "gurgaon",
                "noida", "kolkata", "ahmedabad", "jaipur", "kochi", "chandigarh", "indore", "coimbatore", "thiruvananthapuram"]


def location_ok(location: str, prefs: dict) -> bool:
    wanted = [w.lower() for w in prefs.get("locations", [])]
    if not wanted or not location:
        return True
    if "india" in wanted:
        wanted += INDIA_CITIES
    loc = location.lower()
    return any(w in loc for w in wanted) or ("remote" in loc and "remote" in wanted)


def score_job(llm, job: dict, profiles: list[dict], prefs: dict) -> dict:
    resumes = "\n\n".join(
        f"=== RESUME id={p['id']} ({p['name']}) ===\n{resume_text(p)[:9000]}" for p in profiles
    )
    prompt = f"""JOB
Company: {job['company']}
Title: {job['title']}
Location: {job.get('location','')}
Description:
{(job.get('description') or '(no description available, judge from the title)')[:9000]}

CANDIDATE RESUMES
{resumes}

Candidate constraints: at most {prefs.get('max_years_required', 2)} years of experience; preferred locations {prefs.get('locations', [])}.

Return JSON:
{{"profile_id": "<id of the best-fitting resume>",
  "score": <0-100; >=80 strong fit, 60-79 worth applying, <60 weak; cap at 40 if required experience clearly exceeds the constraint>,
  "years_required": <number or null>,
  "reasons": ["<=3 short reasons"],
  "missing": ["skills or keywords the JD wants that the resume lacks"]}}"""
    return llm.json(SYSTEM, prompt, max_tokens=4000)
