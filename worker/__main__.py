"""SHADOW worker.

  python -m worker            run forever: app tasks every few seconds, every user's agent each hour,
                              interview reminders and morning digests
  python -m worker once       one full run for every user, then exit (for cron / testing)
"""
from __future__ import annotations

import signal
import sys
import time
from pathlib import Path
import traceback
from datetime import datetime, timezone

from dotenv import load_dotenv

load_dotenv()

from . import db  # noqa: E402
from .pipeline import (NotConfigured, shared_llm_ready, apply_job, context, cover_letter, morning_digests, reminders,  # noqa: E402
                       run_user, search_company, tailor_job)

HOUR = 3600
HEARTBEAT = Path("/tmp/worker-heartbeat")  # touched every loop; the container healthcheck reads its age
_stop = False


def _request_stop(signum, _frame) -> None:
    """Finish the current task, then exit (docker stop / redeploys send SIGTERM)."""
    global _stop
    _stop = True
    print(f"signal {signum}: stopping after the current task", flush=True)


def recover_orphans() -> None:
    """Tasks left 'running' by a crash or restart are failed, never retried: retrying an apply could submit twice."""
    n = db.q("UPDATE tasks SET status='failed', error=%s, finished_at=now() WHERE status='running' RETURNING id",
             "The worker restarted while this was running. Try again.")
    if n:
        print(f"marked {len(n)} interrupted task(s) as failed")


def claim_task() -> dict | None:
    return db.one("""UPDATE tasks SET status='running' WHERE id = (
                       SELECT id FROM tasks WHERE status='queued' ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1)
                     RETURNING *""")


def handle(task: dict) -> dict:
    uid, p = task["user_id"], task["payload"] or {}
    if task["type"] == "run_agent":
        return run_user(uid)
    ctx = context(uid)
    if task["type"] == "search_company":
        company = db.one("SELECT * FROM companies WHERE id=%s AND user_id=%s", p["companyId"], uid)
        return search_company(ctx, company)
    if task["type"] == "cover_letter":
        return cover_letter(ctx, p)
    if task["type"] == "parse_resume":
        from .resume import parse_resume

        doc = db.one("SELECT * FROM documents WHERE id=%s AND user_id=%s", p.get("documentId"), uid)
        if not doc:
            raise ValueError("Uploaded file not found")
        return parse_resume(ctx["llm"], doc["filename"], bytes(doc["content"]))
    job = db.one("SELECT * FROM jobs WHERE id=%s AND user_id=%s", p.get("jobId"), uid)
    if not job:
        raise ValueError("Job not found")
    if task["type"] == "tailor":
        return {k: v["id"] for k, v in tailor_job(ctx, job).items()}
    if task["type"] == "apply":  # you tapped Apply, so submitting is allowed
        return {"result": apply_job(ctx, job, allow_submit=True)}
    raise ValueError(f"Unknown task {task['type']}")


def friendly(e: Exception) -> str:
    """Turn AI-provider errors into something a person can act on."""
    m = str(e)
    if "401" in m or "403" in m or "authentication" in m.lower() or "api key" in m.lower():
        return "The AI key was rejected. If you added your own key, check it in Settings; otherwise the app's AI is down, so try later."
    if "402" in m or "insufficient" in m.lower() or "credit" in m.lower() or "quota" in m.lower():
        return "The AI account is out of credit. If you use your own key, top it up; otherwise try again later."
    if "404" in m and "model" in m.lower():
        return "The AI provider doesn't know that model name. If you use your own key, check the model in Settings."
    if "429" in m or "rate limit" in m.lower():
        return "The AI is busy right now. Try again in a minute."
    return "The agent could not finish this task. Check the input and try again."


def drain_tasks() -> None:
    for _ in range(10):
        if _stop or not (task := claim_task()):
            break
        HEARTBEAT.touch()
        print(f"[task] {task['type']} {task['id']}")
        try:
            result = handle(task)
            db.q("UPDATE tasks SET status='done', result=%s, finished_at=now() WHERE id=%s", db.js(result), task["id"])
        except NotConfigured as e:
            db.q("UPDATE tasks SET status='failed', error=%s, finished_at=now() WHERE id=%s", str(e), task["id"])
        except Exception as e:
            traceback.print_exc()
            db.q("UPDATE tasks SET status='failed', error=%s, finished_at=now() WHERE id=%s", friendly(e), task["id"])


def run_everyone() -> None:
    # With a shared key on the server every user can run; otherwise only users who added their own key.
    need_key = "" if shared_llm_ready() else " AND s.llm_api_key_enc IS NOT NULL"
    users = db.q("SELECT u.id, u.email FROM users u JOIN settings s ON s.user_id=u.id WHERE s.agent_enabled" + need_key)
    for u in users:
        print(f"[run] {u['id']}")
        try:
            print("   ", run_user(u["id"]))
        except NotConfigured as e:
            print("   skipped:", e)
        except Exception:
            traceback.print_exc()
        drain_tasks()  # don't make app requests wait for everyone's run


def main() -> None:
    if sys.argv[1:] == ["once"]:
        run_everyone()
        return
    signal.signal(signal.SIGTERM, _request_stop)
    signal.signal(signal.SIGINT, _request_stop)
    recover_orphans()
    last_run, last_tick = 0.0, 0.0
    print("worker started", flush=True)
    while not _stop:
        try:
            HEARTBEAT.touch()
            drain_tasks()
            now = time.time()
            if now - last_tick > 300:
                reminders()
                morning_digests()
                last_tick = now
            if now - last_run > HOUR and not _stop:
                last_run = now
                print(f"[hourly] {datetime.now(timezone.utc):%Y-%m-%d %H:%M} UTC", flush=True)
                run_everyone()
        except Exception:
            traceback.print_exc()
            time.sleep(10)
        for _ in range(5):  # sleep in short steps so a stop request is noticed quickly
            if _stop:
                break
            time.sleep(1)
    print("worker stopped", flush=True)


if __name__ == "__main__":
    main()
