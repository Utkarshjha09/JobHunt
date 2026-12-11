"""Find every open role at a company, given only its name (or its careers URL).

Most companies host their careers page on an applicant-tracking system (ATS) that
publishes a public JSON feed. We try those first because they are complete and reliable:
Greenhouse, Lever, Ashby, SmartRecruiters, Workable and Workday. If none matches, we load
the company's own careers page and let the LLM read the job list off it.
"""
from __future__ import annotations

import html
import re
import time
from urllib.parse import quote_plus, urljoin, urlparse

import httpx
from bs4 import BeautifulSoup

from .netguard import PublicTransport

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) ShadowJobAgent/1.0"}
TIMEOUT = 20


def _client() -> httpx.Client:
    # Every request and redirect hop must go to a public address (see netguard).
    return httpx.Client(headers=UA, timeout=TIMEOUT, follow_redirects=True, max_redirects=5,
                        transport=PublicTransport(), trust_env=False)


def html_to_text(s: str) -> str:
    return BeautifulSoup(html.unescape(s or ""), "html.parser").get_text("\n", strip=True)


def slug_candidates(company: str) -> list[str]:
    base = re.sub(r"\b(inc|ltd|llc|pvt|private|limited|technologies|technology|labs|corp)\b\.?", "", company.lower())
    words = re.findall(r"[a-z0-9]+", base)
    full = re.findall(r"[a-z0-9]+", company.lower())
    out = ["".join(words), "-".join(words), "".join(full), "-".join(full), words[0] if words else ""]
    seen, res = set(), []
    for s in out:
        if s and s not in seen:
            seen.add(s)
            res.append(s)
    return res


# ---------- ATS feeds ----------

def greenhouse(c, company, slug):
    r = c.get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true")
    if r.status_code != 200 or not r.json().get("jobs"):
        return None
    return [
        dict(id=f"greenhouse:{j['id']}", company=company, title=j["title"],
             location=(j.get("location") or {}).get("name", ""), url=j["absolute_url"],
             apply_url=j["absolute_url"], source="greenhouse", description=html_to_text(j.get("content", "")))
        for j in r.json()["jobs"]
    ]


def lever(c, company, slug):
    r = c.get(f"https://api.lever.co/v0/postings/{slug}?mode=json")
    if r.status_code != 200 or not isinstance(r.json(), list) or not r.json():
        return None
    jobs = []
    for j in r.json():
        desc = j.get("descriptionPlain", "") + "\n" + "\n".join(
            f"{l.get('text','')}\n{html_to_text(l.get('content',''))}" for l in j.get("lists", []))
        jobs.append(dict(id=f"lever:{j['id']}", company=company, title=j["text"],
                         location=(j.get("categories") or {}).get("location", ""), url=j["hostedUrl"],
                         apply_url=j.get("applyUrl") or j["hostedUrl"], source="lever", description=desc))
    return jobs


def ashby(c, company, slug):
    r = c.get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}")
    if r.status_code != 200 or not r.json().get("jobs"):
        return None
    return [
        dict(id=f"ashby:{j['id']}", company=company, title=j["title"], location=j.get("location", ""),
             url=j.get("jobUrl", ""), apply_url=j.get("applyUrl") or j.get("jobUrl", ""), source="ashby",
             description=j.get("descriptionPlain") or html_to_text(j.get("descriptionHtml", "")))
        for j in r.json()["jobs"]
    ]


def smartrecruiters(c, company, slug):
    r = c.get(f"https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100")
    if r.status_code != 200 or not r.json().get("content"):
        return None
    jobs = []
    for j in r.json()["content"]:
        loc = j.get("location") or {}
        url = f"https://jobs.smartrecruiters.com/{slug}/{j['id']}"
        jobs.append(dict(id=f"smartrecruiters:{j['id']}", company=company, title=j["name"],
                         location=", ".join(x for x in (loc.get("city"), loc.get("country")) if x),
                         url=url, apply_url=url, source="smartrecruiters", description="", _detail=j.get("ref")))
    return jobs


def workable(c, company, slug):
    r = c.get(f"https://apply.workable.com/api/v1/widget/accounts/{slug}")
    if r.status_code != 200 or not r.json().get("jobs"):
        return None
    return [
        dict(id=f"workable:{j['shortcode']}", company=company, title=j["title"],
             location=", ".join(x for x in (j.get("city"), j.get("country")) if x), url=j["url"],
             apply_url=j.get("application_url") or j["url"], source="workable", description="")
        for j in r.json()["jobs"]
    ]


def workday(c, company, url):
    """url like https://acme.wd5.myworkdayjobs.com/en-US/External"""
    p = urlparse(url)
    tenant = p.netloc.split(".")[0]
    parts = [x for x in p.path.split("/") if x and not re.fullmatch(r"[a-z]{2}-[A-Z]{2}", x)]
    if not parts:
        return None
    site = parts[0]
    api = f"https://{p.netloc}/wday/cxs/{tenant}/{site}/jobs"
    jobs, offset, total = [], 0, 0
    while offset < 400:
        body = {"appliedFacets": {}, "limit": 20, "offset": offset, "searchText": ""}
        for wait in (0, 5, 15):
            time.sleep(wait)
            r = c.post(api, json=body, headers={"Accept": "application/json"})
            if r.status_code != 429:
                break
        if r.status_code != 200:
            if r.status_code == 429:
                print("  Workday is rate-limiting; try again in a few minutes.")
            break
        data = r.json()
        for j in data.get("jobPostings", []):
            path = j.get("externalPath", "")
            jobs.append(dict(id=f"workday:{tenant}:{path.rsplit('_', 1)[-1]}", company=company, title=j["title"],
                             location=j.get("locationsText", ""), url=f"https://{p.netloc}/{site}{path}",
                             apply_url=f"https://{p.netloc}/{site}{path}", source="workday", description="",
                             _detail=f"https://{p.netloc}/wday/cxs/{tenant}/{site}{path}"))
        offset += 20
        total = data.get("total") or total  # only the first page reports it
        if not data.get("jobPostings") or offset >= total:
            break
    return jobs or None


SLUG_FEEDS = [greenhouse, lever, ashby, smartrecruiters, workable]

ATS_LINK_PATTERNS = [
    (r"boards(?:-api)?\.greenhouse\.io/(?:embed/job_board\?for=|v1/boards/)?([a-z0-9_-]+)", greenhouse),
    (r"job-boards\.greenhouse\.io/([a-z0-9_-]+)", greenhouse),
    (r"jobs\.lever\.co/([a-z0-9_.-]+)", lever),
    (r"jobs\.ashbyhq\.com/([a-z0-9_.-]+)", ashby),
    (r"(?:jobs|careers)\.smartrecruiters\.com/([A-Za-z0-9_-]+)", smartrecruiters),
    (r"apply\.workable\.com/([a-z0-9_-]+)", workable),
]


def fill_details(c, jobs: list[dict]) -> None:
    """Fetch descriptions for feeds whose list endpoint omits them."""
    for j in jobs:
        if j.get("description"):
            continue
        try:
            if j["source"] == "smartrecruiters" and j.get("_detail"):
                d = c.get(j["_detail"]).json()
                secs = (d.get("jobAd") or {}).get("sections", {})
                j["description"] = "\n".join(html_to_text(s.get("text", "")) for s in secs.values())
                j["apply_url"] = d.get("applyUrl") or j["apply_url"]
            elif j["source"] == "workday" and j.get("_detail"):
                d = c.get(j["_detail"]).json()
                j["description"] = html_to_text((d.get("jobPostingInfo") or {}).get("jobDescription", ""))
            elif j["source"] == "workable":
                short = j["id"].split(":")[-1]
                acct = urlparse(j["url"]).path.strip("/").split("/")[0]
                d = c.get(f"https://apply.workable.com/api/v2/accounts/{acct}/jobs/{short}")
                if d.status_code == 200:
                    dj = d.json()
                    j["description"] = html_to_text(dj.get("description", "") + dj.get("requirements", ""))
        except Exception:
            pass
        j.pop("_detail", None)


def find_careers_page(c, company: str) -> str | None:
    for slug in slug_candidates(company)[:2]:
        for url in (f"https://www.{slug}.com/careers", f"https://careers.{slug}.com", f"https://www.{slug}.com/jobs",
                    f"https://www.{slug}.in/careers", f"https://{slug}.com/careers", f"https://www.{slug}.io/careers"):
            try:
                r = c.get(url)
                if r.status_code == 200 and len(r.text) > 500:
                    return str(r.url)
            except httpx.HTTPError:
                continue
    return None


def jobs_from_page(c, company: str, url: str, llm) -> tuple[list[dict], str]:
    r = c.get(url)
    page = r.text
    found = str(r.url)
    # 1. The page may link or embed an ATS board.
    for pat, feed in ATS_LINK_PATTERNS:
        m = re.search(pat, page + " " + found, re.I)
        if m:
            jobs = feed(c, company, m.group(1))
            if jobs:
                return jobs, f"{feed.__name__} (linked from careers page)"
    m = re.search(r"https://[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com/[A-Za-z0-9_/-]+", page + " " + found)
    if m:
        jobs = workday(c, company, m.group(0))
        if jobs:
            return jobs, "workday (linked from careers page)"
    if llm is None:
        return [], "none"
    # 2. Let the LLM read the page.
    soup = BeautifulSoup(page, "html.parser")
    links = [f"{a.get_text(' ', strip=True)[:120]} -> {urljoin(found, a['href'])}"
             for a in soup.find_all("a", href=True) if a.get_text(strip=True)]
    text = soup.get_text("\n", strip=True)[:15000] + "\n\nLINKS:\n" + "\n".join(links[:400])
    data = llm.json(
        "You extract job postings from a company careers web page.",
        f"Company: {company}\nPage: {found}\n\n{text}\n\n"
        'Return {"jobs":[{"title":"","location":"","url":""}]} listing every open position on the page '
        "(only real job postings, not navigation links). Empty list if none.",
    )
    jobs = []
    for i, j in enumerate((data or {}).get("jobs", [])):
        u = j.get("url") or found
        jobs.append(dict(id=f"web:{urlparse(u).netloc}:{abs(hash(u)) % 10**10}", company=company,
                         title=j.get("title", "?"), location=j.get("location", ""), url=u, apply_url=u,
                         source="careers-page", description=""))
    for j in jobs:  # pull each JD page
        if j["url"] != found:
            try:
                j["description"] = html_to_text(c.get(j["url"]).text)[:12000]
            except httpx.HTTPError:
                pass
    return jobs, "careers page (read by LLM)"


def discover(company: str, llm=None, url: str | None = None) -> tuple[list[dict], str]:
    """Returns (jobs, where_found)."""
    with _client() as c:
        if url:
            if "myworkdayjobs.com" in url:
                jobs = workday(c, company, url) or []
                fill_details(c, jobs)
                return jobs, "workday"
            jobs, where = jobs_from_page(c, company, url, llm)
            fill_details(c, jobs)
            return jobs, where
        for slug in slug_candidates(company):
            for feed in SLUG_FEEDS:
                try:
                    jobs = feed(c, company, slug)
                except (httpx.HTTPError, ValueError):
                    jobs = None
                if jobs:
                    fill_details(c, jobs)
                    return jobs, f"{feed.__name__} ({slug})"
        page = find_careers_page(c, company)
        if page:
            jobs, where = jobs_from_page(c, company, page, llm)
            fill_details(c, jobs)
            return jobs, where
    return [], "not found"


def portal_search_links(company: str, roles: list[str]) -> dict[str, str]:
    """Search links for job portals whose terms forbid scraping/bots. You open these yourself."""
    q = quote_plus(company)
    r = quote_plus(f"{company} {' OR '.join(roles[:3])}")
    dashed = re.sub(r"[^a-z0-9]+", "-", company.lower()).strip("-")
    return {
        "LinkedIn": f"https://www.linkedin.com/jobs/search/?keywords={q}",
        "Naukri": f"https://www.naukri.com/{dashed}-jobs",
        "Indeed": f"https://in.indeed.com/jobs?q={q}",
        "Wellfound": f"https://wellfound.com/company/{dashed}/jobs",
        "Google Jobs": f"https://www.google.com/search?q={r}+jobs&ibp=htl;jobs",
    }
