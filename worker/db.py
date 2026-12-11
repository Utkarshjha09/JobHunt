"""Postgres access. Tables are created by the server (Prisma); see server/prisma/schema.prisma."""
from __future__ import annotations

import json
import os
import uuid
from contextlib import contextmanager
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

_conn: psycopg.Connection | None = None


# Query-string options that only Prisma understands; libpq (psycopg) refuses unknown ones.
_PRISMA_ONLY = {"pgbouncer", "connection_limit", "pool_timeout", "schema", "statement_cache_size", "socket_timeout"}


def dsn() -> str:
    """The database URL without Prisma-only options, so the same Supabase URLs work for both.

    Prefers DIRECT_URL (Supabase session pooler: one steady connection), else DATABASE_URL."""
    parts = urlsplit(os.environ.get("DIRECT_URL") or os.environ["DATABASE_URL"])
    query = [(k, v) for k, v in parse_qsl(parts.query) if k not in _PRISMA_ONLY]
    return urlunsplit(parts._replace(query=urlencode(query)))


def conn() -> psycopg.Connection:
    global _conn
    if _conn is None or _conn.closed:
        # prepare_threshold=None: Supabase's transaction pooler (PgBouncer) can't hold prepared statements.
        _conn = psycopg.connect(dsn(), row_factory=dict_row, autocommit=True, prepare_threshold=None,
                                connect_timeout=15, keepalives=1, keepalives_idle=30)
    return _conn


def q(sql: str, *params) -> list[dict]:
    global _conn
    for attempt in (1, 2):
        try:
            with conn().cursor() as cur:
                cur.execute(sql, params)
                return cur.fetchall() if cur.description else []
        except psycopg.OperationalError:
            # Hosted Postgres drops idle connections; reconnect once and retry.
            if attempt == 2:
                raise
            try:
                if _conn is not None:
                    _conn.close()
            finally:
                _conn = None
    return []


def one(sql: str, *params) -> dict | None:
    rows = q(sql, *params)
    return rows[0] if rows else None


@contextmanager
def tx():
    with conn().transaction():
        yield


def new_id() -> str:
    return str(uuid.uuid4())


def js(v) -> Jsonb:
    return Jsonb(v)


def activity(user_id: str, type_: str, message: str, company_id=None, job_id=None, platform=None) -> None:
    q("INSERT INTO activities (id, user_id, company_id, job_id, type, message, platform) VALUES (%s,%s,%s,%s,%s,%s,%s)",
      new_id(), user_id, company_id, job_id, type_, message, platform)


def ensure_company(user_id: str, name: str, watching: bool = False) -> dict:
    name = name.strip()[:120] or "Unknown"
    row = one("SELECT * FROM companies WHERE user_id=%s AND lower(name)=lower(%s)", user_id, name)
    if row:
        return row
    return one("INSERT INTO companies (id, user_id, name, watching, updated_at) VALUES (%s,%s,%s,%s, now()) "
               "ON CONFLICT (user_id, name) DO UPDATE SET name=excluded.name RETURNING *",
               new_id(), user_id, name, watching)


STAGE_RANK = {"watching": 0, "applied": 1, "assessment": 2, "interview": 3, "offer": 4}


def bump_stage(company_id: str, stage: str) -> None:
    row = one("SELECT stage FROM companies WHERE id=%s", company_id)
    if not row:
        return
    cur = row["stage"]
    if stage == "rejected":
        if cur in ("watching", "applied", "assessment", "interview"):
            q("UPDATE companies SET stage='rejected', updated_at=now() WHERE id=%s", company_id)
    elif STAGE_RANK.get(stage, 0) > STAGE_RANK.get(cur, -1) or cur == "rejected":
        q("UPDATE companies SET stage=%s, updated_at=now() WHERE id=%s", stage, company_id)


def parse_json(v, default):
    if v is None:
        return default
    return v if not isinstance(v, str) else json.loads(v)
