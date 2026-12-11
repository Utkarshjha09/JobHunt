"""One interface over OpenRouter, OpenAI, Gemini and Claude.

OpenRouter, OpenAI and Gemini all speak the OpenAI chat-completions format, so they share
the `openai` client with different base URLs. Claude goes through the official `anthropic` SDK.
"""
from __future__ import annotations

import json
import re

from .config import env

OPENAI_COMPATIBLE = {
    "openrouter": ("https://openrouter.ai/api/v1", "OPENROUTER_API_KEY"),
    "openai": (None, "OPENAI_API_KEY"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai/", "GEMINI_API_KEY"),
}


def free_router_key():
    key = env("SHARED_OPENROUTER_API_KEY")
    if not key and env("SHARED_LLM_PROVIDER").lower() == "openrouter":
        key = env("SHARED_LLM_API_KEY")
    return key


class EmptyCompletion(RuntimeError):
    pass


class LLM:
    def __init__(self, cfg: dict, api_key: str | None = None, *, client_options=None):
        """cfg = {"llm": {"provider", "model"}}. api_key overrides the .env key (the app stores one per user)."""
        client_options = client_options or {}
        llm_cfg = cfg.get("llm", {})
        self.provider = llm_cfg.get("provider", "openrouter").lower()
        self.model = llm_cfg.get("model")
        self.free_only = env("OPENROUTER_FREE_ONLY").lower() == "true"
        if self.free_only:
            own = api_key if self.provider == "openrouter" else None
            self.provider = "openrouter"
            self.model = "google/gemma-4-31b-it:free"
            api_key = own or free_router_key() or env("OPENROUTER_API_KEY")
            if not api_key:
                raise ValueError("An OpenRouter API key is required for free model routing.")
        if not self.model:
            raise SystemExit("Set llm.model in config.yaml")

        if self.provider == "anthropic":
            import anthropic

            # With no key given, the SDK reads ANTHROPIC_API_KEY.
            self.client = anthropic.Anthropic(api_key=api_key, **client_options)
        elif self.provider in OPENAI_COMPATIBLE:
            from openai import OpenAI

            base_url, key_name = OPENAI_COMPATIBLE[self.provider]
            key = api_key or env(key_name)
            if not key:
                raise SystemExit(f"{key_name} is empty in .env")
            self.client = OpenAI(api_key=key, base_url=base_url, **client_options)
        else:
            raise SystemExit(f"Unknown llm.provider '{self.provider}'")

    def text(self, system: str, prompt: str, max_tokens: int = 16000) -> str:
        if self.provider == "anthropic":
            kwargs = dict(
                model=self.model,
                max_tokens=max_tokens,
                system=system,
                messages=[{"role": "user", "content": prompt}],
                output_config={"effort": "medium"},
            )
            # Server-side fallback on a policy decline (supported on the 5.x Opus/Sonnet/Fable models).
            if self.model.startswith(("claude-opus-5", "claude-sonnet-5-5", "claude-fable-5")):
                resp = self.client.beta.messages.create(
                    betas=["server-side-fallback-2026-07-01"], fallbacks="default", **kwargs
                )
            else:
                resp = self.client.messages.create(**kwargs)
            if resp.stop_reason == "refusal":
                raise RuntimeError("The model declined this request.")
            return "".join(b.text for b in resp.content if b.type == "text")

        extra = {}
        if self.free_only:
            extra["models"] = [self.model, "openrouter/free"]
        if self.provider == "openrouter":
            # Thinking models can spend the whole token budget on reasoning and return no text.
            extra["reasoning"] = {"effort": "low", "exclude": True}
        routing = {"extra_body": extra} if extra else {}
        resp = self.client.chat.completions.create(
            model=self.model,
            **routing,
            **({"max_completion_tokens": max_tokens} if self.provider == "openai" else {"max_tokens": max_tokens}),
            messages=[{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        )
        if not resp.choices:
            raise EmptyCompletion("The AI provider returned no choices.")
        choice = resp.choices[0]
        if choice.finish_reason == "content_filter" or choice.message.refusal:
            raise RuntimeError("The model declined this request.")
        if not (choice.message.content or "").strip():
            if choice.finish_reason == "length":
                raise EmptyCompletion("The AI ran out of room before writing an answer. Try again.")
            raise EmptyCompletion("The AI provider returned no text.")
        return choice.message.content

    def json(self, system: str, prompt: str, max_tokens: int = 8000):
        """Ask for JSON and parse it, tolerating ```json fences and surrounding prose."""
        raw = self.text(system + "\n\nReply with valid JSON only, no prose.", prompt, max_tokens)
        return parse_json(raw)


def parse_json(raw: str):
    raw = raw.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", raw, re.S)
    if fence:
        raw = fence.group(1).strip()
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        start = min([i for i in (raw.find("{"), raw.find("[")) if i != -1], default=-1)
        end = max(raw.rfind("}"), raw.rfind("]"))
        if start == -1 or end == -1:
            raise
        return json.loads(raw[start : end + 1])
