"""A small client for a local Ollama. Only the calls the app needs."""

from __future__ import annotations

import base64
from collections.abc import Callable
from contextlib import suppress
from typing import Any

import httpx


class ModelUnavailable(Exception):
    """Ollama is not running, or the model tag is not pulled."""


class ModelError(Exception):
    """Ollama answered with an error, or took too long."""


Ask = Callable[[str, str, dict[str, Any]], dict[str, Any]]  # system, user, schema: one answer
UNLOAD_SECONDS = 5.0
EMPTY_THINK = "<think>\n\n</think>\n\n"


class OllamaClient:
    def __init__(
        self,
        url: str,
        timeout_s: float = 300.0,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self._http = httpx.Client(base_url=url, timeout=timeout_s, transport=transport)

    def tags(self, timeout_s: float | None = None) -> dict[str, str]:
        """Model name -> digest of every pulled model."""
        try:
            r = self._http.get("/api/tags", timeout=timeout_s or httpx.USE_CLIENT_DEFAULT)
        except httpx.TransportError as exc:
            raise ModelUnavailable("Ollama is not running") from exc
        if r.status_code != 200:
            raise ModelError(f"Ollama answered {r.status_code}")
        return {m["name"]: m.get("digest", "") for m in r.json().get("models", [])}

    def chat_json(
        self,
        model: str,
        system: str,
        user: str,
        images: list[bytes],
        schema: dict[str, Any],
        prefill_think: bool,
        options: dict[str, Any] | None = None,
    ) -> str:
        message: dict[str, Any] = {"role": "user", "content": user}
        if images:
            message["images"] = [base64.b64encode(i).decode() for i in images]
        messages = [{"role": "system", "content": system}, message]
        if prefill_think:
            messages.append({"role": "assistant", "content": EMPTY_THINK})
        body = {
            "model": model,
            "messages": messages,
            "stream": False,
            "think": False,
            "format": schema,
            "keep_alive": "10m",
            "options": {
                "temperature": 0,
                "num_ctx": 12288,
                "num_predict": 1500,
                **(options or {}),
            },
        }
        try:
            r = self._http.post("/api/chat", json=body)
        except httpx.TimeoutException as exc:
            raise ModelError("the model took too long") from exc
        except httpx.TransportError as exc:
            raise ModelUnavailable("Ollama is not running") from exc
        # the status only: an error body could repeat the prompt
        if r.status_code == 404:
            raise ModelUnavailable(f"{model} is not pulled")
        if r.status_code != 200:
            raise ModelError(f"Ollama answered {r.status_code}")
        try:
            return str(r.json()["message"]["content"])
        except (ValueError, KeyError, TypeError) as exc:
            raise ModelError("Ollama answered with something unreadable") from exc

    def unload(self, model: str) -> bool:
        """Ask Ollama to give a model's memory back now (`keep_alive` 0 with no prompt). A model
        that is not loaded stays unloaded. No failure is raised: the answer says whether Ollama
        did it."""
        body = {"model": model, "keep_alive": 0, "stream": False}
        with suppress(httpx.HTTPError):
            r = self._http.post("/api/generate", json=body, timeout=UNLOAD_SECONDS)
            return r.status_code == 200
        return False

    def embed(self, model: str, texts: list[str]) -> list[list[float]]:
        """One vector per text, from `/api/embed`."""
        body = {"model": model, "input": texts, "keep_alive": "30m"}
        try:
            r = self._http.post("/api/embed", json=body)
        except httpx.TimeoutException as exc:
            raise ModelError("the model took too long") from exc
        except httpx.TransportError as exc:
            raise ModelUnavailable("Ollama is not running") from exc
        # the status only: an error body could repeat the text
        if r.status_code == 404:
            raise ModelUnavailable(f"{model} is not pulled")
        if r.status_code != 200:
            raise ModelError(f"Ollama answered {r.status_code}")
        try:
            vectors = [[float(x) for x in v] for v in r.json()["embeddings"]]
        except (ValueError, KeyError, TypeError) as exc:
            raise ModelError("Ollama answered with something unreadable") from exc
        if len(vectors) != len(texts):
            raise ModelError("Ollama answered with the wrong number of vectors")
        return vectors
