"""Shared helpers for the agent code: environment values and resume text."""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT_DIR = ROOT / "output"  # default folder for tailored resumes (the worker passes a temp folder instead)


def env(name: str, default: str = "") -> str:
    return os.environ.get(name, default).strip()


def resume_text(profile: dict) -> str:
    if profile.get("latex"):  # profiles stored in the app's database carry the source inline
        return profile["latex"]
    path: Path = profile["resume_path"]
    if not path.exists():
        raise SystemExit(f"Resume for profile '{profile['id']}' not found: {path}")
    return path.read_text(encoding="utf-8")
