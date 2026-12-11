"""Google Jobs search through SerpApi (Google has no public Jobs API).

Each result lists where it can be applied ("apply_options"). We prefer links to a company's own
applicant-tracking form (Greenhouse, Lever, Ashby...), which the agent can fill. Links to LinkedIn,
Naukri, Glassdoor etc. are kept for you to open yourself."""
from __future__ import annotations

import re

import httpx

from shadow.discover import html_to_text

ATS = [(r"greenhouse\.io", "greenhouse"), (r"lever\.co", "lever"), (r"ashbyhq\.com", "ashby"),
       (r"smartrecruiters\.com", "smartrecruiters"), (r"workable\.com", "workable"), (r"myworkdayjobs\.com", "workday")]


def search(api_key: str, query: str, location: str = "India", pages: int = 1) -> list[dict]:
    jobs, token = [], None
    for _ in range(pages):
        params = {"engine": "google_jobs", "q": query, "location": location, "hl": "en", "api_key": api_key}
        if token:
            params["next_page_token"] = token
        r = httpx.get("https://serpapi.com/search.json", params=params, timeout=40)
        if r.status_code != 200:
            raise RuntimeError(f"SerpApi error {r.status_code}: {r.text[:200]}")
        data = r.json()
        for j in data.get("jobs_results", []):
            options = j.get("apply_options") or []
            ats = next(((o["link"], src) for o in options for pat, src in ATS if re.search(pat, o.get("link", ""))), None)
            first = options[0]["link"] if options else j.get("share_link", "")
            jobs.append({
                "id": f"google-jobs:{j.get('job_id', '')[:80]}",
                "company": j.get("company_name", "Unknown"),
                "title": j.get("title", ""),
                "location": j.get("location", ""),
                "url": ats[0] if ats else first,
                "apply_url": ats[0] if ats else first,
                # An ATS source means the agent can fill the form; otherwise it's for you to open.
                "source": ats[1] if ats else "google-jobs",
                "via": options[0].get("title") if options else "Google Jobs",
                "description": html_to_text(j.get("description", "")),
            })
        token = (data.get("serpapi_pagination") or {}).get("next_page_token")
        if not token:
            break
    return jobs
