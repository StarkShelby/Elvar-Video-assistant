"""Shared Groq client and bounded retry helpers."""
from __future__ import annotations
import os, random, re, time
from dotenv import load_dotenv
from langchain_groq import ChatGroq

load_dotenv()
MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")
RETRIES = max(0, int(os.getenv("GROQ_MAX_RETRIES", "3")))
OUTPUT_TOKENS = max(128, int(os.getenv("GROQ_MAX_OUTPUT_TOKENS", "1200")))

def get_llm(temperature: float = 0.2, max_tokens: int | None = None) -> ChatGroq:
    key = (os.getenv("GROQ_API_KEY") or "").strip()
    if not key:
        raise RuntimeError("GROQ_API_KEY is not configured on the backend.")
    return ChatGroq(model=MODEL, groq_api_key=key, temperature=temperature,
                    max_tokens=max_tokens or OUTPUT_TOKENS,
                    timeout=float(os.getenv("GROQ_TIMEOUT_SECONDS", "90")),
                    max_retries=0)

def _retry_delay(exc: Exception, attempt: int) -> float:
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", {}) or {}
    for key in ("retry-after", "Retry-After"):
        try:
            return min(60.0, max(1.0, float(headers[key])))
        except (KeyError, TypeError, ValueError):
            pass
    for key in ("x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"):
        value = headers.get(key)
        if value:
            match = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(ms|s)?\s*", str(value), re.I)
            if match:
                seconds = float(match.group(1))
                if (match.group(2) or "").lower() == "ms":
                    seconds /= 1000
                return min(60.0, max(1.0, seconds))
    return min(30.0, 2 ** attempt + random.uniform(.2, .8))

def _retryable(exc: Exception) -> bool:
    status = getattr(exc, "status_code", None) or getattr(
        getattr(exc, "response", None), "status_code", None)
    message = str(exc).lower()
    return status in (429, 500, 502, 503, 504) or "rate limit" in message or "ratelimit" in type(exc).__name__.lower()

def invoke_with_retry(chain, payload, operation="LLM request") -> str:
    for attempt in range(RETRIES + 1):
        try:
            return str(chain.invoke(payload)).strip()
        except Exception as exc:
            if not _retryable(exc) or attempt >= RETRIES:
                if _retryable(exc):
                    raise RuntimeError(
                        f"{operation} hit a Groq rate/service limit after {attempt + 1} attempt(s). "
                        "Wait for the quota window to reset, then retry."
                    ) from exc
                raise
            delay = _retry_delay(exc, attempt)
            print(f"{operation}: temporary Groq limit; retrying in {delay:.1f}s.")
            time.sleep(delay)
    raise RuntimeError(f"{operation} failed.")
