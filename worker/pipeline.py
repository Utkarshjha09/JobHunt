"""Everything the agent does for one user. Called hourly and from app tasks."""
from __future__ import annotations

import os
import re
import tempfile
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from shadow.apply import SUBMIT_SOURCES, apply_unattended
from shadow.discover import discover
from shadow.matcher import keyword_profile, location_ok, score_job
from shadow.tailor import tailor

from . import db
from .ai import NotConfigured, agent_llm, shared_llm_ready
from .crypto import decrypt
from .gmail_sync import send_gmail, sync_gmail
from .notify import notify

SOURCE_NAMES = {"greenhouse": "Greenhouse", "lever": "Lever", "ashby": "Ashby", "workday": "Workday",
                "smartrecruiters": "SmartRecruiters", "workable": "Workable", "careers-page": "Company website",
                "google-jobs": "Google Jobs", "email": "Email"}
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")


SHARED_SERPAPI_KEY = os.environ.get("SHARED_SERPAPI_KEY", "").strip()


def context(user_id: str) -> dict:
    user = db.one("SELECT * FROM users WHERE id=%s", user_id)
    s = db.one("SELECT * FROM settings WHERE user_id=%s", user_id) or {}
    own = decrypt(s.get("llm_api_key_enc"))
    llm = agent_llm(s.get("llm_provider"), s.get("llm_model"), own)
    profiles = [{"id": p["id"], "name": p["name"], "title_keywords": p["title_keywords"], "latex": p["latex"]}
                for p in db.q("SELECT * FROM profiles WHERE user_id=%s ORDER BY created_at", user_id)]
    candidate = dict(s.get("candidate") or {})
    candidate.setdefault("email", user["email"])
    prefs = {"locations": [], "max_years_required": 2, "min_match_score": 65, **(s.get("preferences") or {})}
    return {"user": user, "settings": s, "llm": llm, "profiles": profiles, "candidate": candidate, "prefs": prefs,
            "tz": ZoneInfo(user["timezone"])}


def _job_dict(row: dict, company_name: str) -> dict:
    return {"id": row["external_id"], "company": company_name, "title": row["title"], "location": row["location"],
            "url": row["url"], "apply_url": row["apply_url"] or row["url"], "source": row["source"],
            "description": row["description"]}


# ---------------- discovery & matching ----------------

def store_and_score(ctx, company: dict, jobs: list[dict]) -> tuple[int, int]:
    """Insert new jobs and score them. Returns (new, matched)."""
    uid, new, matched = ctx["user"]["id"], 0, 0
    for j in jobs:
        row = db.one("""INSERT INTO jobs (id, user_id, company_id, external_id, source, title, location, url, apply_url,
                        description, updated_at) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s, now())
                        ON CONFLICT (user_id, external_id) DO UPDATE SET title=excluded.title, url=excluded.url,
                          apply_url=excluded.apply_url, description=CASE WHEN excluded.description<>'' THEN
                          excluded.description ELSE jobs.description END
                        RETURNING *, (xmax = 0) AS inserted""",
                     db.new_id(), uid, company["id"], j["id"], j["source"], j["title"][:300], j.get("location", "")[:200],
                     j.get("url", ""), j.get("apply_url") or j.get("url", ""), j.get("description", ""))
        if not row["inserted"]:
            continue
        new += 1
        cands = keyword_profile(row["title"], ctx["profiles"])
        if not cands or not location_ok(row["location"], ctx["prefs"]):
            db.q("UPDATE jobs SET status='other', score=0 WHERE id=%s", row["id"])
            continue
        try:
            r = score_job(ctx["llm"], j, cands, ctx["prefs"])
        except Exception as e:
            print("   score failed:", e)
            continue
        pid = r.get("profile_id") if r.get("profile_id") in {p["id"] for p in cands} else cands[0]["id"]
        score = int(r.get("score") or 0)
        status = "matched" if score >= int(ctx["prefs"]["min_match_score"]) else "other"
        db.q("UPDATE jobs SET profile_id=%s, score=%s, reasons=%s, missing=%s, status=%s, updated_at=now() WHERE id=%s",
             pid, score, db.js(r.get("reasons", [])), db.js(r.get("missing", [])), status, row["id"])
        if status == "matched":
            matched += 1
    return new, matched


def search_company(ctx, company: dict) -> dict:
    jobs, where = discover(company["name"], ctx["llm"], company["careers_url"])
    db.q("UPDATE companies SET board_found=%s, updated_at=now() WHERE id=%s", where, company["id"])
    new, matched = store_and_score(ctx, company, jobs)
    if new:
        db.activity(ctx["user"]["id"], "found", f"{len(jobs)} open roles ({new} new, {matched} match you) via {where}",
                    company["id"])
    return {"open": len(jobs), "new": new, "matched": matched, "where": where}


def google_jobs_daily(ctx) -> int:
    """Once a day, search Google Jobs for each of your profiles (costs SerpApi credits)."""
    s, uid = ctx["settings"], ctx["user"]["id"]
    key = decrypt(s.get("serpapi_key_enc")) or SHARED_SERPAPI_KEY
    on = db.one("SELECT 1 FROM connections WHERE user_id=%s AND provider='google_jobs' AND status='connected'", uid)
    if not key or not on:
        return 0
    if db.one("SELECT 1 FROM activities WHERE user_id=%s AND type='google_jobs' AND created_at > now() - interval '20 hours'", uid):
        return 0
    from .google_jobs import search

    loc = (ctx["prefs"].get("locations") or ["India"])[0]
    matched = 0
    for p in ctx["profiles"]:
        try:
            jobs = search(key, f"{p['name']} jobs", loc)
        except Exception as e:
            print("   google jobs failed:", e)
            continue
        by_company: dict[str, list] = {}
        for j in jobs:
            by_company.setdefault(j["company"], []).append(j)
        for name, js in by_company.items():
            company = db.ensure_company(uid, name)
            matched += store_and_score(ctx, company, js)[1]
    db.activity(uid, "google_jobs", f"Google Jobs search: {matched} new matching roles")
    return matched


# ---------------- tailoring & applying ----------------

def tailor_job(ctx, job_row: dict) -> dict:
    company = db.one("SELECT name FROM companies WHERE id=%s", job_row["company_id"])
    profile = next((p for p in ctx["profiles"] if p["id"] == job_row["profile_id"]), ctx["profiles"][0] if ctx["profiles"] else None)
    if not profile:
        raise NotConfigured("Add at least one resume (Profiles) first.")
    with tempfile.TemporaryDirectory() as tmp:
        out = tailor(ctx["llm"], _job_dict(job_row, company["name"]), profile, ctx["candidate"], Path(tmp))
        db.q("DELETE FROM documents WHERE job_id=%s", job_row["id"])
        docs = {}
        for f in out.iterdir():
            kind = {".pdf": "resume_pdf", ".tex": "resume_tex"}.get(f.suffix)
            if f.name == "cover_letter.txt":
                kind = "cover_letter"
            if kind:
                docs[kind] = db.one("INSERT INTO documents (id, user_id, job_id, kind, filename, content) "
                                    "VALUES (%s,%s,%s,%s,%s,%s) RETURNING id, filename",
                                    db.new_id(), ctx["user"]["id"], job_row["id"], kind, f.name, f.read_bytes())
    return docs


def _doc(job_id: str, kind: str):
    return db.one("SELECT * FROM documents WHERE job_id=%s AND kind=%s", job_id, kind)


def _default_letter(ctx, audience="hr"):
    return db.one("SELECT * FROM cover_letters WHERE user_id=%s ORDER BY (audience=%s AND is_default) DESC, is_default DESC, "
                  "updated_at DESC LIMIT 1", ctx["user"]["id"], audience)


def _fill(text: str, vars: dict) -> str:
    return re.sub(r"\{\{\s*(\w+)\s*\}\}", lambda m: vars.get(m.group(1), ""), text or "")


def mark_applied(ctx, job_row, via: str, note: str) -> None:
    db.q("UPDATE jobs SET status='applied', applied_at=now(), applied_via=%s, applied_by='agent', review_note=%s, "
         "updated_at=now() WHERE id=%s", via, note, job_row["id"])
    db.bump_stage(job_row["company_id"], "applied")
    db.activity(ctx["user"]["id"], "applied", f"Agent applied to {job_row['title']} via {via}", job_row["company_id"],
                job_row["id"], via)


def apply_job(ctx, job_row: dict, allow_submit: bool) -> str:
    """Tailor if needed, then submit on the ATS form or email HR. Otherwise mark for your review."""
    if not _doc(job_row["id"], "resume_tex"):
        tailor_job(ctx, job_row)
    company = db.one("SELECT * FROM companies WHERE id=%s", job_row["company_id"])
    pdf, cover_doc = _doc(job_row["id"], "resume_pdf"), _doc(job_row["id"], "cover_letter")
    cover = bytes(cover_doc["content"]).decode() if cover_doc else ""
    via = SOURCE_NAMES.get(job_row["source"], job_row["source"].title())
    s = ctx["settings"]

    if allow_submit and job_row["source"] in SUBMIT_SOURCES:
        with tempfile.TemporaryDirectory() as tmp:
            pdf_path = None
            if pdf:
                pdf_path = Path(tmp) / pdf["filename"]
                pdf_path.write_bytes(bytes(pdf["content"]))
            status, note = apply_unattended(_job_dict(job_row, company["name"]), ctx["candidate"], pdf_path, cover, ctx["llm"])
        if status == "applied":
            mark_applied(ctx, job_row, via, note)
            return "applied"
    else:
        note = f"Open the {via} link and apply." if job_row["source"] not in SUBMIT_SOURCES else \
            "Auto-submit is off in Settings. Review and apply."

    # Postings that say "send your resume to hr@…": email them with your default cover letter.
    hr = company["hr_email"] or next(iter(EMAIL_RE.findall(job_row["description"] or "")), None)
    if s.get("auto_email_hr") and hr and pdf:
        letter = _default_letter(ctx)
        vars = {"company": company["name"], "role": job_row["title"], "hr_name": "Hiring Team",
                "my_name": ctx["user"]["name"]}
        subject = _fill(letter["subject"], vars) if letter else f"Application for {job_row['title']}"
        body = _fill(letter["body"], vars) if letter else cover
        try:
            gid = send_gmail(ctx["user"]["id"], hr, subject, body, (pdf["filename"], bytes(pdf["content"])))
            db.q("""INSERT INTO emails (id, user_id, gmail_id, direction, from_addr, to_addr, subject, snippet, sent_at, kind,
                    platform, summary, company_id, job_id) VALUES (%s,%s,%s,'out','me',%s,%s,%s,now(),
                    'application_confirmation','Email to HR',%s,%s,%s) ON CONFLICT DO NOTHING""",
                 db.new_id(), ctx["user"]["id"], gid, hr, subject, body[:300], f"Resume sent to {hr}", company["id"], job_row["id"])
            mark_applied(ctx, job_row, "Email to HR", f"Emailed {hr}")
            return "applied"
        except Exception as e:
            note += f" (Emailing HR failed: {str(e)[:80]})"

    db.q("UPDATE jobs SET status='needs_review', review_note=%s, updated_at=now() WHERE id=%s", note, job_row["id"])
    db.activity(ctx["user"]["id"], "needs_review", f"{job_row['title']}: {note}", job_row["company_id"], job_row["id"], via)
    return "needs_review"


def applied_today_by_agent(ctx) -> int:
    start = datetime.now(ctx["tz"]).replace(hour=0, minute=0, second=0, microsecond=0)
    return db.one("SELECT count(*) n FROM jobs WHERE user_id=%s AND applied_by='agent' AND applied_at >= %s",
                  ctx["user"]["id"], start)["n"]


# ---------------- schedule help ----------------

def prep_plans(ctx) -> int:
    """For each upcoming test/interview, a short prep plan and a priority so you know which to focus on."""
    uid = ctx["user"]["id"]
    upcoming = db.q("""SELECT e.*, c.name company, j.title job_title, j.description, j.missing FROM events e
                       LEFT JOIN companies c ON c.id=e.company_id LEFT JOIN jobs j ON j.id=e.job_id
                       WHERE e.user_id=%s AND e.starts_at > now() AND e.starts_at < now() + interval '14 days'
                       ORDER BY e.starts_at""", uid)
    todo = [e for e in upcoming if not e["prep_plan"] and e["kind"] != "class"]
    if not todo:
        return 0
    overview = "\n".join(f"- {e['starts_at']:%a %d %b %H:%M} {e['kind']}: {e['title']} ({e['company'] or e['platform'] or ''})"
                         for e in upcoming)
    resume = ctx["profiles"][0]["latex"][:5000] if ctx["profiles"] else ""
    for e in todo:
        try:
            r = ctx["llm"].json(
                "You are a placement mentor for a job seeker in India. Be concrete and brief.",
                f"""Upcoming schedule:
{overview}

Plan for THIS one: {e['kind']} — {e['title']} at {e['company'] or e['platform'] or 'unknown'}
Role: {e['job_title'] or ''}
Job description: {(e['description'] or '')[:3000]}
Skill gaps noted: {e['missing']}
Candidate resume (LaTeX): {resume}

Return JSON {{"priority": "high|medium|low", "why": "<one line: why focus on it, considering clashes and stage>",
"plan": ["5-7 bullet steps: topics to revise, likely question types, where to practise (e.g. HackerRank, LeetCode,
IndiaBix, company's past papers), what to prepare to say"]}}""", max_tokens=2000)
            plan = f"Priority: {r.get('priority','medium')} — {r.get('why','')}\n" + "\n".join(f"• {x}" for x in r.get("plan", []))
            db.q("UPDATE events SET prep_plan=%s, priority=%s WHERE id=%s", plan, r.get("priority", "medium"), e["id"])
        except Exception as ex:
            print("   prep plan failed:", ex)
    return len(todo)


def cover_letter(ctx, payload: dict) -> dict:
    job = db.one("SELECT j.*, c.name company FROM jobs j JOIN companies c ON c.id=j.company_id WHERE j.id=%s AND j.user_id=%s",
                 payload.get("jobId"), ctx["user"]["id"]) if payload.get("jobId") else None
    resume = ctx["profiles"][0]["latex"][:8000] if ctx["profiles"] else ""
    if job and job["profile_id"]:
        resume = next((p["latex"] for p in ctx["profiles"] if p["id"] == job["profile_id"]), resume)[:8000]
    audience = payload.get("audience", "hr")
    r = ctx["llm"].json(
        "You write short, specific cover letters/emails. Only true claims from the resume. No clichés.",
        f"""Audience: {'an HR/recruiter email' if audience == 'hr' else 'a cover letter for the company application'}
{"Role: " + job['title'] + " at " + job['company'] + chr(10) + "JD: " + (job['description'] or '')[:5000] if job else
 "Make it a reusable template: use {{company}}, {{role}}, {{hr_name}} and {{my_name}} placeholders."}
Extra instructions: {payload.get('instructions') or 'none'}
Candidate name: {ctx['user']['name']}
Resume (LaTeX): {resume}

Return JSON {{"subject": "...", "body": "<150-220 words>"}}""", max_tokens=3000)
    return {"subject": r.get("subject", ""), "body": r.get("body", "")}


# ---------------- the hourly run ----------------

def run_user(user_id: str) -> dict:
    ctx = context(user_id)
    uid, s = ctx["user"]["id"], ctx["settings"]
    stats = {"searched": 0, "new": 0, "matched": 0, "applied": 0, "review": 0, "mail": {}}
    for company in db.q("SELECT * FROM companies WHERE user_id=%s AND watching ORDER BY updated_at", uid):
        try:
            r = search_company(ctx, company)
            stats["searched"] += 1
            stats["new"] += r["new"]
            stats["matched"] += r["matched"]
        except Exception as e:
            print(f"   {company['name']}: {e}")
    stats["matched"] += google_jobs_daily(ctx)

    limit = int(s.get("daily_apply_limit") or 0)
    budget = max(0, limit - applied_today_by_agent(ctx))
    applied_via: dict[str, int] = {}
    for job in db.q("SELECT * FROM jobs WHERE user_id=%s AND status='matched' ORDER BY score DESC LIMIT %s", uid, budget):
        try:
            res = apply_job(ctx, job, allow_submit=bool(s.get("auto_submit")))
        except Exception as e:
            print(f"   apply {job['title']}: {e}")
            continue
        if res == "applied":
            stats["applied"] += 1
            via = db.one("SELECT applied_via FROM jobs WHERE id=%s", job["id"])["applied_via"]
            applied_via[via] = applied_via.get(via, 0) + 1
        else:
            stats["review"] += 1

    try:
        stats["mail"] = sync_gmail(ctx["user"], ctx["llm"])
    except Exception as e:
        stats["mail"] = {"error": str(e)[:200]}
    prep_plans(ctx)

    db.activity(uid, "run", f"Searched {stats['searched']} companies · {stats['new']} new roles · "
                f"{stats['matched']} matches · applied {stats['applied']} · {stats['review']} need you")
    if stats["applied"] or stats["review"]:
        parts = ", ".join(f"{k} {v}" for k, v in applied_via.items())
        notify(uid, ctx["user"].get("push_token"),
               f"Applied to {stats['applied']} role(s)" + (f" ({parts})" if parts else ""),
               f"{stats['review']} role(s) need your review." if stats["review"] else "All done for this hour.",
               source="Shadow Agent", target={"screen": "today"})
    return stats


def reminders() -> None:
    """1-hour heads-up for anything on the schedule."""
    for e in db.q("""SELECT e.*, u.push_token, u.timezone, c.name company FROM events e JOIN users u ON u.id=e.user_id
                     LEFT JOIN companies c ON c.id=e.company_id
                     WHERE e.reminded_at IS NULL AND e.starts_at BETWEEN now() AND now() + interval '65 minutes'"""):
        when = e["starts_at"].astimezone(ZoneInfo(e["timezone"]))
        origin = e["company"] or e["platform"]
        title = f"In 1 hour: {e['kind']}"
        if origin:
            title += f" — {origin}"
        body = f"{e['title']} at {when:%I:%M %p}"
        if e["link"]:
            body += f"\n{e['link']}"
        notify(e["user_id"], e["push_token"], title, body,
               source=f"Schedule · {origin}" if origin else "Schedule",
               target={"screen": "schedule"}, dedupe_key=f"reminder:{e['id']}:{e['starts_at'].isoformat()}")
        db.q("UPDATE events SET reminded_at=now() WHERE id=%s", e["id"])


def morning_digests() -> None:
    for u in db.q("SELECT * FROM users WHERE onboarded_at IS NOT NULL OR push_token IS NOT NULL"):
        now = datetime.now(ZoneInfo(u["timezone"]))
        if now.hour < u["digest_hour"]:
            continue
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        if db.one("SELECT 1 FROM activities WHERE user_id=%s AND type='digest' AND created_at >= %s", u["id"], start):
            continue
        since = now - timedelta(hours=24)
        applied = db.q("SELECT applied_via, count(*) n FROM jobs WHERE user_id=%s AND applied_at >= %s GROUP BY 1", u["id"], since)
        replies = db.one("SELECT count(*) n FROM emails WHERE user_id=%s AND direction='in' AND sent_at >= %s AND kind "
                         "NOT IN ('other','application_confirmation')", u["id"], since)["n"]
        today = db.q("SELECT e.*, c.name company FROM events e LEFT JOIN companies c ON c.id=e.company_id WHERE e.user_id=%s "
                     "AND e.starts_at BETWEEN %s AND %s ORDER BY starts_at", u["id"], now, start + timedelta(days=1))
        total = sum(r["n"] for r in applied)
        lines = [f"Applied: {total}" + (" (" + ", ".join(f"{r['applied_via']} {r['n']}" for r in applied) + ")" if applied else ""),
                 f"HR / company replies: {replies}"]
        lines += [f"{e['starts_at'].astimezone(ZoneInfo(u['timezone'])):%I:%M %p} {e['kind']}: {e['company'] or e['title']}"
                  for e in today] or ["Nothing scheduled today."]
        notify(u["id"], u["push_token"], "Good morning — your job search", "\n".join(lines),
               source="Shadow Agent", target={"screen": "today"}, dedupe_key=f"digest:{now.date().isoformat()}")
        db.activity(u["id"], "digest", "Morning digest sent")
