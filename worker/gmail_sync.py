"""Read the user's Gmail (in and sent), classify job mail, and turn it into tracker updates:
applications made on any platform, HR replies, interviews, tests, classes — plus push alerts."""
from __future__ import annotations

import base64
import json
import os
import re
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from bs4 import BeautifulSoup
from google.auth.transport.requests import Request
from google.oauth2.credentials import Credentials
from googleapiclient.discovery import build

from . import db
from .crypto import decrypt, encrypt
from .notify import notify

# Sender domain / keyword → platform name shown in the app.
PLATFORMS = [
    (r"linkedin\.com", "LinkedIn"), (r"naukri\.com|naukri", "Naukri"), (r"indeed\.com", "Indeed"),
    (r"glassdoor", "Glassdoor"), (r"unstop\.com|dare2compete", "Unstop"), (r"hackerearth\.com", "HackerEarth"),
    (r"hackerrank\.com", "HackerRank"), (r"gradpartner", "GradPartner"), (r"wellfound\.com|angel\.co", "Wellfound"),
    (r"internshala\.com", "Internshala"), (r"instahyre\.com", "Instahyre"), (r"cutshort\.io", "Cutshort"),
    (r"hirist\.", "Hirist"), (r"greenhouse\.io", "Greenhouse"), (r"lever\.co", "Lever"), (r"ashbyhq\.com", "Ashby"),
    (r"myworkday|workday\.com", "Workday"), (r"smartrecruiters\.com", "SmartRecruiters"), (r"workable\.com", "Workable"),
    (r"mettl\.com|mercer", "Mercer Mettl"), (r"codility\.com", "Codility"), (r"hirepro|amcat|aspiringminds", "Assessment portal"),
    (r"zoom\.us|calendly\.com|meet\.google\.com|teams\.microsoft", None),
]
HINTS = ("application", "applied", "interview", "assessment", "test", "quiz", "challenge", "hackathon", "candidate",
         "position", "role", "opening", "recruit", "hiring", "offer", "shortlist", "next steps", "schedule",
         "webinar", "session", "class", "workshop", "resume", "cv", "opportunity", "hr")
IGNORE = re.compile(r"job alert|jobs for you|recommended jobs|new jobs matching|people viewed|newsletter|digest", re.I)

SYSTEM = ("You triage a job seeker's email. Extract facts only from the email; never invent dates, links or "
          "companies. Job-alert/recommendation emails are not applications.")


def platform_of(text: str) -> str | None:
    t = text.lower()
    for pat, name in PLATFORMS:
        if re.search(pat, t):
            return name
    return None


def _creds(token_json: dict) -> Credentials:
    c = Credentials(
        token=token_json.get("access_token"), refresh_token=token_json.get("refresh_token"),
        token_uri="https://oauth2.googleapis.com/token",
        client_id=os.environ["GOOGLE_CLIENT_ID"], client_secret=os.environ["GOOGLE_CLIENT_SECRET"],
    )
    c.refresh(Request())
    return c


def _body(payload) -> str:
    texts = []

    def walk(p):
        mt = p.get("mimeType", "")
        data = (p.get("body") or {}).get("data")
        if data and mt in ("text/plain", "text/html"):
            raw = base64.urlsafe_b64decode(data + "==").decode("utf-8", "replace")
            texts.append(BeautifulSoup(raw, "html.parser").get_text("\n", strip=True) if mt == "text/html" else raw)
        for c in p.get("parts", []) or []:
            walk(c)

    walk(payload)
    plain = [t for t in texts if t]
    return (plain[0] if plain else "")[:6000]


def _to_dt(s: str | None, tz: str) -> datetime | None:
    if not s:
        return None
    try:
        d = datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None
    return d if d.tzinfo else d.replace(tzinfo=ZoneInfo(tz))


def sync_gmail(user: dict, llm, limit: int = 60) -> dict:
    conn = db.one("SELECT * FROM connections WHERE user_id=%s AND provider='gmail' AND status='connected'", user["id"])
    if not conn or not conn["token_enc"]:
        return {"skipped": "gmail not connected"}
    tokens = json.loads(decrypt(conn["token_enc"]))
    creds = _creds(tokens)
    if creds.token != tokens.get("access_token"):
        tokens["access_token"] = creds.token
        db.q("UPDATE connections SET token_enc=%s WHERE id=%s AND token_enc=%s",
             encrypt(json.dumps(tokens)), conn["id"], conn["token_enc"])
    gmail = build("gmail", "v1", credentials=creds, cache_discovery=False)
    me = (conn["account"] or "").lower()

    # First sync looks back 30 days; after that, from the last point everything was handled.
    since = (conn["last_sync_at"] or datetime.now(timezone.utc) - timedelta(days=30)) - timedelta(hours=1)
    query = f"after:{int(since.timestamp())} -category:promotions -category:social"
    ids, page = [], None
    while len(ids) < 300:
        res = gmail.users().messages().list(userId="me", q=query, maxResults=100, pageToken=page).execute()
        ids += [m["id"] for m in res.get("messages", [])]
        page = res.get("nextPageToken")
        if not page:
            break

    companies = [r["name"] for r in db.q("SELECT name FROM companies WHERE user_id=%s", user["id"])]
    stats = {"seen": 0, "job_mail": 0, "events": 0}
    # Mail not handled this run (AI failed, or over the per-run limit) must be read again next run,
    # so the sync point only moves up to the oldest such message.
    resume_from = None
    last_handled = None
    for gid in reversed(ids):
        if stats["seen"] >= limit:
            resume_from = resume_from or last_handled or since
            break
        if db.one("SELECT 1 FROM emails WHERE user_id=%s AND gmail_id=%s", user["id"], gid):
            continue
        m = gmail.users().messages().get(userId="me", id=gid, format="full").execute()
        h = {x["name"].lower(): x["value"] for x in m["payload"].get("headers", [])}
        subject, frm, to = h.get("subject", ""), h.get("from", ""), h.get("to", "")
        direction = "out" if "SENT" in m.get("labelIds", []) else "in"
        sent_at = datetime.fromtimestamp(int(m["internalDate"]) / 1000, timezone.utc)
        last_handled = sent_at
        blob = f"{subject} {frm} {to}".lower()
        platform = platform_of(frm if direction == "in" else to) or platform_of(subject)

        def store(kind="other", summary="", company_id=None, job_id=None):
            db.q("""INSERT INTO emails (id, user_id, gmail_id, thread_id, direction, from_addr, to_addr, subject, snippet,
                    sent_at, kind, platform, summary, company_id, job_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (user_id, gmail_id) DO NOTHING""",
                 db.new_id(), user["id"], gid, m.get("threadId"), direction, frm[:300], to[:300], subject[:500],
                 m.get("snippet", "")[:500], sent_at, kind, platform, summary[:500], company_id, job_id)

        relevant = (platform or any(c.lower() in blob for c in companies) or any(w in blob for w in HINTS))
        if not relevant or IGNORE.search(subject) or (direction == "out" and to.lower().strip() == me):
            store()
            continue
        stats["seen"] += 1
        body = _body(m["payload"])
        try:
            r = llm.json(SYSTEM, f"""Now: {datetime.now(ZoneInfo(user['timezone'])).isoformat(timespec='minutes')} ({user['timezone']})
Direction: {"I SENT this" if direction == "out" else "I RECEIVED this"}
FROM: {frm}
TO: {to}
SUBJECT: {subject}
BODY:
{body}

Return JSON:
{{"job_related": bool,
  "kind": "application_confirmation|interview|assessment|quiz|class|rejection|offer|needs_reply|hr_outreach|other",
  "company": "<hiring company, not the job portal; empty if unknown>",
  "role": "<job title or empty>",
  "platform": "<LinkedIn, Naukri, Unstop, company website... where this happened, or empty>",
  "event": null or {{"title": "...", "kind": "interview|assessment|quiz|class|deadline", "start": "<ISO 8601 with offset>",
                    "end": "<ISO or null>", "link": "<url or empty>"}},
  "hr_email": "<recruiter's own email if a person wrote it, else empty>",
  "action_needed": "<what I must do, or empty>",
  "summary": "<one sentence>"}}
'application_confirmation' = an application I made was sent/received (including emails I sent to HR with my resume).
Only fill "event" when a specific date/time is stated (for tests with a deadline use kind "deadline").""", max_tokens=2000)
        except Exception as e:
            print("  classify failed:", e)
            resume_from = resume_from or sent_at
            continue
        if not r.get("job_related"):
            store()
            continue

        stats["job_mail"] += 1
        kind = r.get("kind") or "other"
        platform = r.get("platform") or platform or ("Email to HR" if direction == "out" else None)
        company = db.ensure_company(user["id"], r["company"]) if r.get("company") else None
        cid = company["id"] if company else None
        job = None
        if cid:
            role = (r.get("role") or "").strip()
            job = (role and db.one("SELECT * FROM jobs WHERE company_id=%s AND title ILIKE %s ORDER BY updated_at DESC",
                                   cid, f"%{role[:60]}%")) or \
                db.one("SELECT * FROM jobs WHERE company_id=%s AND applied_at IS NOT NULL ORDER BY applied_at DESC", cid)
        store(kind, r.get("summary", ""), cid, job["id"] if job else None)
        if r.get("hr_email") and cid and direction == "in":
            db.q("UPDATE companies SET hr_email=COALESCE(hr_email, %s) WHERE id=%s", r["hr_email"], cid)

        if kind == "application_confirmation" and cid:
            if not job:
                job = db.one("""INSERT INTO jobs (id, user_id, company_id, external_id, source, title, status, applied_at,
                                applied_via, applied_by, updated_at) VALUES (%s,%s,%s,%s,'email',%s,'applied',%s,%s,'you',now())
                                ON CONFLICT (user_id, external_id) DO NOTHING RETURNING *""",
                             db.new_id(), user["id"], cid, f"email:{gid}", r.get("role") or "Application", sent_at, platform)
            elif not job["applied_at"]:
                db.q("UPDATE jobs SET status='applied', applied_at=%s, applied_via=%s, applied_by='you', updated_at=now() "
                     "WHERE id=%s", sent_at, platform, job["id"])
            db.bump_stage(cid, "applied")
            db.activity(user["id"], "applied", f"Applied to {r.get('role') or 'a role'} via {platform or 'email'}",
                        cid, job["id"] if job else None, platform)
        elif kind in ("interview", "assessment", "quiz", "rejection", "offer"):
            status = {"quiz": "assessment", "rejection": "rejected"}.get(kind, kind)
            if job:
                db.q("UPDATE jobs SET status=%s, updated_at=now() WHERE id=%s", status, job["id"])
            if cid:
                db.bump_stage(cid, status)
        if direction == "in" and kind != "other":
            db.activity(user["id"], "email_in", r.get("summary", subject), cid, job["id"] if job else None, platform)
        elif direction == "out":
            db.activity(user["id"], "email_out", f"You emailed {to}: {subject}", cid, job["id"] if job else None, platform)

        ev = r.get("event") or None
        start = _to_dt(ev.get("start"), user["timezone"]) if ev else None
        if ev and start:
            row = db.one("""INSERT INTO events (id, user_id, company_id, job_id, kind, title, starts_at, ends_at, link, platform,
                            source_id) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                            ON CONFLICT (user_id, source_id) DO NOTHING RETURNING *""",
                         db.new_id(), user["id"], cid, job["id"] if job else None, ev.get("kind") or kind,
                         ev.get("title") or subject, start, _to_dt(ev.get("end"), user["timezone"]),
                         ev.get("link") or None, platform, gid)
            if row:
                stats["events"] += 1
                db.activity(user["id"], "event", f"{row['kind'].title()} scheduled: {row['title']}", cid, row["job_id"], platform)

        if direction == "in" and kind in ("interview", "assessment", "quiz", "class", "offer", "needs_reply", "hr_outreach"):
            when = f"\n{start.astimezone(ZoneInfo(user['timezone'])):%a %d %b, %I:%M %p}" if start else ""
            action = f"\n{r['action_needed']}" if r.get("action_needed") else ""
            origin = r.get("company") or platform or frm
            title = kind.replace("_", " ").title()
            if origin:
                title = f"{title}: {origin}"
            target = {"screen": "company", "companyId": cid} if cid else {"screen": "mail"}
            notify(user["id"], user.get("push_token"), title, f"{r.get('summary') or subject}{when}{action}",
                   source=f"Gmail · {frm[:300]}" if frm else "Gmail",
                   target=target, dedupe_key=f"gmail:{gid}")

    if resume_from:
        db.q("UPDATE connections SET last_sync_at=%s WHERE id=%s", resume_from, conn["id"])
    else:
        db.q("UPDATE connections SET last_sync_at=now() WHERE id=%s", conn["id"])
    return stats


def send_gmail(user_id: str, to: str, subject: str, body: str, attachment: tuple[str, bytes] | None = None) -> str:
    """Used by the agent to email HR with the default cover letter + tailored resume."""
    from email.message import EmailMessage

    conn = db.one("SELECT * FROM connections WHERE user_id=%s AND provider='gmail' AND status='connected'", user_id)
    if not conn:
        raise RuntimeError("Gmail not connected")
    creds = _creds(json.loads(decrypt(conn["token_enc"])))
    msg = EmailMessage()
    msg["To"], msg["From"], msg["Subject"] = to, conn["account"], subject
    msg.set_content(body)
    if attachment:
        msg.add_attachment(attachment[1], maintype="application", subtype="pdf", filename=attachment[0])
    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode()
    sent = build("gmail", "v1", credentials=creds, cache_discovery=False).users().messages().send(
        userId="me", body={"raw": raw}).execute()
    return sent["id"]
