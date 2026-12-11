"""Open a job's application form in a real browser, fill it, upload the tailored resume.

By default it stops before Submit so you can check every answer and solve any captcha.
Set apply.auto_submit: true in config.yaml to let it press Submit on Greenhouse/Lever/Ashby forms.
"""
from __future__ import annotations

import re
from pathlib import Path
from urllib.parse import urlsplit

from .browser_proxy import ATS_DOMAINS, ATS_HOSTS, browser_proxy

FIELD_RULES = [  # (regex on label/name/placeholder/id, candidate key)
    (r"first.?name|given.?name|fname", "first_name"),
    (r"last.?name|surname|family.?name|lname", "last_name"),
    (r"^name$|full.?name|your name", "full_name"),
    (r"e-?mail", "email"),
    (r"phone|mobile|contact number", "phone"),
    (r"linkedin", "linkedin"),
    (r"github", "github"),
    (r"portfolio|website|personal site", "portfolio"),
    (r"current (company|employer)|organi[sz]ation", "current_company"),
    (r"location|city|where are you based", "location"),
    (r"notice period", "notice_period"),
    (r"expected (ctc|salary|compensation)", "expected_ctc"),
    (r"years of experience|total experience", "years_experience"),
]

SUBMIT_SOURCES = frozenset(ATS_HOSTS)


def _describe(el) -> str:
    js = """e => {
      const id = e.id; let lab = '';
      if (id) { const l = document.querySelector(`label[for="${CSS.escape(id)}"]`); if (l) lab = l.innerText; }
      if (!lab) { const l = e.closest('label') || e.closest('div,fieldset')?.querySelector('label,legend'); if (l) lab = l.innerText; }
      return [lab, e.name, e.placeholder, e.id, e.getAttribute('aria-label')].filter(Boolean).join(' | ');
    }"""
    try:
        return el.evaluate(js) or ""
    except Exception:
        return ""


def fill_form(page, candidate: dict, resume_pdf: Path | None, cover: str, llm, job: dict) -> list[str]:
    cand = dict(candidate)
    cand["full_name"] = f"{cand.get('first_name','')} {cand.get('last_name','')}".strip()
    log, unknown = [], []

    if resume_pdf and resume_pdf.exists():
        files = page.locator("input[type=file]")
        if files.count():
            target = files.first
            for i in range(files.count()):
                if re.search(r"resume|cv", _describe(files.nth(i)), re.I):
                    target = files.nth(i)
                    break
            target.set_input_files(str(resume_pdf))
            log.append(f"uploaded {resume_pdf.name}")

    inputs = page.locator("input[type=text]:visible, input[type=email]:visible, input[type=tel]:visible, "
                          "input[type=url]:visible, input:not([type]):visible, textarea:visible")
    for i in range(inputs.count()):
        el = inputs.nth(i)
        try:
            if el.input_value():
                continue
        except Exception:
            continue
        desc = _describe(el)
        if re.search(r"cover letter", desc, re.I) and cover:
            el.fill(cover)
            log.append("cover letter")
            continue
        for pat, key in FIELD_RULES:
            if re.search(pat, desc, re.I) and cand.get(key) not in (None, ""):
                el.fill(str(cand[key]))
                log.append(f"{key}")
                break
        else:
            if desc.strip():
                unknown.append((el, desc))

    # Free-text screening questions: draft answers from the resume, flagged for your review.
    if unknown and llm:
        qs = [d[:200] for _, d in unknown]
        try:
            ans = llm.json(
                "You fill job application questions truthfully for a candidate. If the answer is not known "
                "from the data given, return an empty string for it.",
                f"Candidate: {cand}\nJob: {job['title']} at {job['company']}\nQuestions: {qs}\n"
                'Return {"answers": ["..."]} with one answer per question, same order.',
                max_tokens=4000,
            ).get("answers", [])
            for (el, desc), a in zip(unknown, ans):
                if a:
                    el.fill(str(a))
                    log.append(f"drafted: {desc[:40]}")
        except Exception as e:
            log.append(f"could not draft answers: {e}")
    return log


def _open_form(page, url: str) -> None:
    page.goto(url, wait_until="domcontentloaded")
    page.wait_for_timeout(2500)
    # Many job pages show the description first with an "Apply" button.
    for label in ("Apply for this job", "Apply now", "Apply", "I'm interested"):
        btn = page.get_by_role("button", name=re.compile(label, re.I)).or_(
            page.get_by_role("link", name=re.compile(label, re.I)))
        if btn.count() and not page.locator("input[type=file]").count():
            try:
                btn.first.click(timeout=3000)
                page.wait_for_timeout(2500)
            except Exception:
                pass
            break


def _has_captcha(page) -> bool:
    return page.locator("iframe[src*=captcha], iframe[title*=reCAPTCHA], .h-captcha, iframe[src*=turnstile]").count() > 0


def apply_unattended(job: dict, candidate: dict, resume_pdf: Path | None, cover: str, llm) -> tuple[str, str]:
    """Headless apply for the server worker. Returns (status, note):
    ('applied', ...) when submitted and a confirmation appeared, otherwise ('needs_review', reason)."""
    from playwright.sync_api import sync_playwright

    if job["source"] not in SUBMIT_SOURCES:
        return "needs_review", f"{job['source']} forms aren't submitted automatically. Open the link to apply."
    if not resume_pdf or not resume_pdf.exists():
        return "needs_review", "No compiled resume PDF; tailored .tex is ready."
    url = job.get("apply_url") or job["url"]
    hosts = ATS_HOSTS[job["source"]]
    try:
        target = urlsplit(url)
        allowed = (target.scheme == "https" and target.hostname in hosts and target.port in (None, 443)
                   and target.username is None and target.password is None)
    except ValueError:
        allowed = False
    if not allowed:
        return "needs_review", "Open the application link yourself to review its destination."
    with browser_proxy(hosts, ATS_DOMAINS[job["source"]]) as proxy, sync_playwright() as p:
        try:
            # Chromium's own sandbox can't start inside Docker's default seccomp profile, so it stays off, as
            # before. The isolation is the non-root container and the proxy, which only reaches the ATS's domains.
            browser = p.chromium.launch(headless=True, chromium_sandbox=False, proxy={"server": proxy}, args=[
                "--proxy-bypass-list=<-loopback>", "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
            ])
        except Exception:
            return "needs_review", "The isolated application browser could not start. Open the link yourself."
        page = browser.new_page(service_workers="block", accept_downloads=False)
        # Captcha scripts live on other domains, so the proxy blocks them and their iframe never appears.
        # A blocked captcha request still means the form has one.
        blocked_captcha = []
        page.on("requestfailed", lambda r: "captcha" in (urlsplit(r.url).hostname or "") and blocked_captcha.append(r.url))
        try:
            _open_form(page, url)
            fill_form(page, candidate, resume_pdf, cover, llm, job)
            if blocked_captcha or _has_captcha(page):
                return "needs_review", "Form is filled but has a captcha — finish it yourself."
            # Required fields still empty → a human has to answer them.
            empty_required = page.locator("input[required]:visible, textarea[required]:visible, select[required]:visible")
            missing = [i for i in range(empty_required.count()) if not empty_required.nth(i).input_value()]
            if missing:
                return "needs_review", f"{len(missing)} required question(s) need your answer."
            page.get_by_role("button", name=re.compile(r"submit", re.I)).first.click(timeout=5000)
            page.wait_for_timeout(6000)
            body = page.inner_text("body").lower()
            if re.search(r"thank you|application (has been )?(submitted|received)|we('ve| have) received", body):
                return "applied", "Submitted; confirmation shown."
            return "needs_review", "Clicked Submit but saw no confirmation — check your email or the page."
        except Exception as e:
            return "needs_review", f"Automatic apply failed: {str(e)[:150]}"
        finally:
            browser.close()


def apply(job: dict, cfg: dict, resume_pdf: Path | None, cover: str, llm) -> bool:
    from playwright.sync_api import sync_playwright

    url = job.get("apply_url") or job["url"]
    auto = cfg.get("apply", {}).get("auto_submit", False) and job["source"] in SUBMIT_SOURCES
    with sync_playwright() as p:
        browser = p.chromium.launch_persistent_context(
            user_data_dir=str(Path("data/browser-profile").resolve()),
            headless=cfg.get("apply", {}).get("headless", False),
        )
        page = browser.pages[0] if browser.pages else browser.new_page()
        _open_form(page, url)
        log = fill_form(page, cfg.get("candidate", {}), resume_pdf, cover, llm, job)
        print("  filled:", ", ".join(log) or "nothing recognised")

        captcha = _has_captcha(page)
        if auto and not captcha:
            page.get_by_role("button", name=re.compile(r"submit", re.I)).first.click()
            page.wait_for_timeout(5000)
            print("  submitted.")
            browser.close()
            return True

        print("  >> Review the form in the browser window, fix anything, and press Submit yourself.")
        answer = input("  Did you submit it? [y/N] ").strip().lower()
        browser.close()
        return answer == "y"
