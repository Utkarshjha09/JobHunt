"""Select an available provider for each agent job."""
import json
import random

import anthropic
import openai

from shadow.config import env
from shadow.llm import EmptyCompletion, LLM, free_router_key


class NotConfigured(Exception):
    pass


DEFAULT_MODELS = {"gemini": "gemini-3.5-flash", "openai": "gpt-5-mini", "openrouter": "openrouter/auto"}


def shared_providers():
    if env("OPENROUTER_FREE_ONLY").lower() == "true":
        key = free_router_key()
        return {"openrouter": ("openrouter/free", key)} if key else {}
    primary = env("SHARED_LLM_PROVIDER").lower()
    model, key = env("SHARED_LLM_MODEL"), env("SHARED_LLM_API_KEY")
    configured = {}
    if primary and model and key:
        configured[primary] = (model, key)
    for provider, default in DEFAULT_MODELS.items():
        prefix = f"SHARED_{provider.upper()}"
        key = env(f"{prefix}_API_KEY")
        if key:
            configured.setdefault(provider, (env(f"{prefix}_MODEL") or default, key))
    return configured


def shared_llm_ready():
    return bool(shared_providers())


def agent_llm(provider=None, model=None, key=None):
    configured = shared_providers()
    preferred = env("SHARED_LLM_PROVIDER").lower()
    if env("OPENROUTER_FREE_ONLY").lower() == "true":
        if (provider or "").lower() == "openrouter" and key:
            configured["openrouter"] = ("openrouter/free", key)
        if not configured:
            raise NotConfigured("Set SHARED_OPENROUTER_API_KEY to use OpenRouter free models.")
    elif provider and model and key:
        preferred = provider.lower()
        configured[preferred] = (model, key)
    if not configured:
        raise NotConfigured("The AI isn't set up on the server yet.")
    providers = list(configured)
    random.shuffle(providers)
    if preferred in configured:
        providers.remove(preferred)
        providers.insert(0, preferred)
    clients = []
    options = {"max_retries": 0, "timeout": 90.0} if len(providers) > 1 else {}
    for name in providers:
        model, key = configured[name]
        clients.append(LLM({"llm": {"provider": name, "model": model}}, key, client_options=options))
    return AvailableLLM(clients) if len(clients) > 1 else clients[0]


def provider_unavailable(exc):
    body = exc.body if isinstance(exc.body, dict) else {}
    error = body.get("error", body)
    if not isinstance(error, dict):
        error = {}
    code = str(error.get("code", "")).lower()
    if code in {"content_filter", "moderation_blocked", "content_policy_violation"}:
        return False
    if exc.status_code == 400:
        codes = {code}
        codes.update(str(detail.get("reason", "")).lower()
                     for detail in error.get("details") or [] if isinstance(detail, dict))
        return bool(codes & {"api_key_invalid", "api_key_expired", "model_not_found", "invalid_model"})
    return exc.status_code in {401, 402, 403, 404, 408, 409, 429} or exc.status_code >= 500


class AvailableLLM:
    def __init__(self, clients):
        self.clients = clients
        self.active = 0

    def text(self, system, prompt, max_tokens=16000):
        return self._request("text", system, prompt, max_tokens)

    def json(self, system, prompt, max_tokens=8000):
        return self._request("json", system, prompt, max_tokens)

    def _request(self, method, system, prompt, max_tokens):
        for offset in range(len(self.clients)):
            index = (self.active + offset) % len(self.clients)
            client = self.clients[index]
            try:
                result = getattr(client, method)(system, prompt, max_tokens)
            except (openai.APIStatusError, anthropic.APIStatusError) as exc:
                if not provider_unavailable(exc):
                    raise
            except (openai.APIConnectionError, anthropic.APIConnectionError, EmptyCompletion, json.JSONDecodeError):
                pass
            else:
                self.active = index
                return result
        names = ", ".join(client.provider for client in self.clients)
        raise RuntimeError(f"No configured AI provider could complete this request ({names}).")
