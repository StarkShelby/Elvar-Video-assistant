"""Supadata transcript API client for YouTube videos."""

from __future__ import annotations

import logging
import os
import time
from urllib.parse import quote, urlparse

import httpx
from dotenv import load_dotenv


SUPADATA_API_BASE_URL = "https://api.supadata.ai/v1"
SUPADATA_TRANSCRIPT_TIMEOUT_SECONDS = 10 * 60
SUPADATA_POLL_INTERVAL_SECONDS = 1
YOUTUBE_OEMBED_URL = "https://www.youtube.com/oembed"
logger = logging.getLogger(__name__)


class SupadataTranscriptError(RuntimeError):
    """Raised when Supadata cannot return a usable transcript."""


def is_youtube_url(url: str) -> bool:
    """Return whether a URL uses a supported YouTube host."""
    try:
        parsed = urlparse(url.strip())
        hostname = (parsed.hostname or "").lower()
    except ValueError:
        return False
    return parsed.scheme in {"http", "https"} and (
        hostname == "youtu.be"
        or hostname == "youtube.com"
        or hostname.endswith(".youtube.com")
    )


def fetch_youtube_title(url: str) -> str | None:
    """Fetch the public video title from YouTube's oEmbed endpoint."""
    if not is_youtube_url(url):
        raise SupadataTranscriptError("Please provide a valid YouTube video URL.")

    try:
        response = httpx.get(
            YOUTUBE_OEMBED_URL,
            params={"url": url.strip(), "format": "json"},
            timeout=httpx.Timeout(10.0, connect=5.0),
        )
        response.raise_for_status()
        payload = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Could not retrieve YouTube video title: %s", exc)
        return None

    title = payload.get("title") if isinstance(payload, dict) else None
    if not isinstance(title, str) or not title.strip():
        logger.warning("YouTube oEmbed response did not contain a video title.")
        return None
    return title.strip()


def _language_code(language: str) -> str:
    normalized = language.strip().lower()
    if normalized in {"english", "en"}:
        return "en"
    if normalized in {"hinglish", "hindi", "hi"}:
        return "hi"
    raise ValueError(f"Unsupported transcript language: {language}")


def _response_error(response: httpx.Response) -> SupadataTranscriptError:
    try:
        payload = response.json()
    except ValueError:
        payload = {}

    if isinstance(payload, dict):
        message = payload.get("message") or payload.get("details") or payload.get("error")
    else:
        message = None

    detail = str(message) if message else response.reason_phrase
    return SupadataTranscriptError(
        f"Supadata transcript request failed (HTTP {response.status_code}): {detail}"
    )


def _extract_transcript(payload: dict) -> tuple[str, float | None]:
    content = payload.get("content")
    if isinstance(content, str):
        transcript = content.strip()
        duration_seconds = None
    elif isinstance(content, list):
        chunks = [item for item in content if isinstance(item, dict)]
        transcript = " ".join(
            text
            for item in chunks
            if isinstance((text := item.get("text")), str) and text.strip()
        ).strip()
        end_times = [
            item["offset"] + item["duration"]
            for item in chunks
            if isinstance(item.get("offset"), (int, float))
            and isinstance(item.get("duration"), (int, float))
        ]
        duration_seconds = max(end_times) / 1000 if end_times else None
    else:
        transcript = ""
        duration_seconds = None

    if not transcript:
        raise SupadataTranscriptError(
            "Supadata returned an empty transcript. The video may not contain speech "
            "or a usable transcript."
        )
    return transcript, duration_seconds


def fetch_youtube_transcript(
    url: str, language: str = "english"
) -> tuple[str, float | None]:
    """Fetch a YouTube transcript and its duration (when Supadata provides it)."""
    if not is_youtube_url(url):
        raise SupadataTranscriptError("Please provide a valid YouTube video URL.")

    api_key = (os.getenv("SUPADATA_API_KEY") or "").strip()
    if not api_key:
        load_dotenv()
        api_key = (os.getenv("SUPADATA_API_KEY") or "").strip()
    if not api_key:
        raise SupadataTranscriptError(
            "SUPADATA_API_KEY is not configured on the backend."
        )

    headers = {"x-api-key": api_key}
    params = {
        "url": url.strip(),
        "lang": _language_code(language),
        "text": "false",
        "mode": "auto",
    }
    deadline = time.monotonic() + SUPADATA_TRANSCRIPT_TIMEOUT_SECONDS

    try:
        with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0)) as client:
            response = client.get(
                f"{SUPADATA_API_BASE_URL}/transcript",
                params=params,
                headers=headers,
            )
            if response.status_code not in {200, 202}:
                raise _response_error(response)

            try:
                payload = response.json()
            except ValueError as exc:
                raise SupadataTranscriptError(
                    "Supadata returned an invalid transcript response."
                ) from exc
            job_id = payload.get("jobId") if isinstance(payload, dict) else None
            if job_id:
                while True:
                    if time.monotonic() >= deadline:
                        raise SupadataTranscriptError(
                            "Supadata transcript processing timed out."
                        )

                    time.sleep(SUPADATA_POLL_INTERVAL_SECONDS)
                    job_response = client.get(
                        f"{SUPADATA_API_BASE_URL}/transcript/{quote(str(job_id), safe='')}",
                        headers=headers,
                    )
                    if job_response.status_code != 200:
                        raise _response_error(job_response)

                    try:
                        job_payload = job_response.json()
                    except ValueError as exc:
                        raise SupadataTranscriptError(
                            "Supadata returned an invalid transcript job response."
                        ) from exc
                    if not isinstance(job_payload, dict):
                        raise SupadataTranscriptError(
                            "Supadata returned an invalid transcript job response."
                        )

                    status = job_payload.get("status")
                    if status == "completed":
                        payload = job_payload
                        break
                    if status == "failed":
                        error = job_payload.get("error")
                        raise SupadataTranscriptError(
                            f"Supadata transcript processing failed: {error or 'unknown error'}"
                        )
                    if status not in {"queued", "active"}:
                        raise SupadataTranscriptError(
                            f"Supadata returned an unknown transcript job status: {status!r}"
                        )

            if not isinstance(payload, dict):
                raise SupadataTranscriptError(
                    "Supadata returned an invalid transcript response."
                )
            return _extract_transcript(payload)
    except httpx.TimeoutException as exc:
        raise SupadataTranscriptError(
            "Timed out while contacting Supadata for the video transcript."
        ) from exc
    except httpx.RequestError as exc:
        raise SupadataTranscriptError(
            f"Could not connect to Supadata: {exc}"
        ) from exc
