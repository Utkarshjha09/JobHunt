"""Persist account notifications and optionally deliver them through Expo."""

from __future__ import annotations

import httpx

from . import db


def notify(user_id: str, token: str | None, title: str, body: str, *, source: str,
           target: dict[str, str], dedupe_key: str | None = None) -> None:
    notification = db.one(
        """INSERT INTO notifications (id, user_id, title, body, source, target, dedupe_key)
           VALUES (%s,%s,%s,%s,%s,%s,%s)
           ON CONFLICT (user_id, dedupe_key) DO NOTHING RETURNING id""",
        db.new_id(), user_id, title, body, source, db.js(target), dedupe_key,
    )
    if notification is None or not token or not token.startswith(("ExponentPushToken[", "ExpoPushToken[")):
        return

    try:
        response = httpx.post(
            "https://exp.host/--/api/v2/push/send",
            json={"to": token, "title": title, "body": body[:400],
                  "data": {**target, "notificationId": notification["id"]},
                  "sound": "default", "channelId": "default", "priority": "high"},
            timeout=15,
        )
        response.raise_for_status()
        ticket = response.json().get("data", {})
        if ticket.get("status") == "error":
            print(f"push rejected: {ticket.get('details', {}).get('error', 'unknown')}")
    except (httpx.HTTPError, ValueError) as e:
        print("push failed:", e)
