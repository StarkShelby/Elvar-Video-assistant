"""Sequential hosted Groq transcription for uploaded media chunks."""

from __future__ import annotations

import os
import random
import time
import math
from pathlib import Path
from typing import Callable

import httpx
from dotenv import load_dotenv

load_dotenv()

from utils.audio_processor import (
    DEFAULT_CHUNK_SECONDS,
    MAX_AUDIO_CHUNK_BYTES,
    MAX_AUDIO_DURATION_SECONDS,
    audio_chunk_count,
    extract_audio_chunk,
    get_audio_duration,
)

GROQ_TRANSCRIPT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
TRANSCRIPTION_MODEL = os.getenv(
    "GROQ_TRANSCRIPTION_MODEL",
    "whisper-large-v3-turbo",
)
MAX_TRANSCRIPTION_FILE_BYTES = MAX_AUDIO_CHUNK_BYTES
TRANSCRIPTION_TIMEOUT_SECONDS = max(
    30.0,
    float(os.getenv("GROQ_TRANSCRIPTION_TIMEOUT_SECONDS", "180")),
)
TRANSCRIPTION_RETRIES = max(
    0,
    int(os.getenv("GROQ_TRANSCRIPTION_RETRIES", "3")),
)

_LANGUAGE_CODES = {
    "english": "en",
    "en": "en",
    "hindi": "hi",
    "hi": "hi",
    "hinglish": "hi",
}


class TranscriptionError(RuntimeError):
    """Raised when the hosted transcription service cannot transcribe audio."""


def _resolve_language(language: str | None) -> str | None:
    if language is None or not str(language).strip():
        return None
    normalized = str(language).strip().lower()
    return _LANGUAGE_CODES.get(normalized, normalized)


def _retry_delay(response: httpx.Response | None, attempt: int) -> float:
    if response is not None:
        retry_after = response.headers.get("retry-after")
        if retry_after:
            try:
                return min(60.0, max(1.0, float(retry_after)))
            except ValueError:
                pass
        reset = response.headers.get("x-ratelimit-reset-requests")
        if reset:
            try:
                return min(60.0, max(1.0, float(reset.rstrip("s"))))
            except ValueError:
                pass
    return min(30.0, 2**attempt + random.uniform(0.2, 0.8))


def _error_detail(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return response.reason_phrase
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict):
            return str(error.get("message") or response.reason_phrase)
        if isinstance(error, str):
            return error
        return str(body.get("message") or response.reason_phrase)
    return response.reason_phrase


def _transcribe_with_client(
    client: httpx.Client,
    path: Path,
    language: str,
) -> str:
    api_key = (os.getenv("GROQ_API_KEY") or "").strip()
    if not api_key:
        raise TranscriptionError("GROQ_API_KEY is not configured on the backend.")
    if path.stat().st_size > MAX_TRANSCRIPTION_FILE_BYTES:
        raise TranscriptionError(
            f"Audio chunk {path.name} exceeds the 24 MB upload limit. "
            "Reduce AUDIO_CHUNK_SECONDS and try again."
        )

    resolved_language = _resolve_language(language)
    data = {
        "model": TRANSCRIPTION_MODEL,
        "response_format": "json",
        "temperature": "0",
    }
    if resolved_language:
        data["language"] = resolved_language
    if str(language).strip().lower() == "hinglish":
        data["prompt"] = "Transcribe naturally spoken Hindi and English, preserving both languages."

    headers = {"Authorization": f"Bearer {api_key}"}
    for attempt in range(TRANSCRIPTION_RETRIES + 1):
        try:
            with path.open("rb") as audio_file:
                response = client.post(
                    GROQ_TRANSCRIPT_URL,
                    headers=headers,
                    data=data,
                    files={"file": (path.name, audio_file, "audio/wav")},
                )
        except httpx.TimeoutException as exc:
            if attempt >= TRANSCRIPTION_RETRIES:
                raise TranscriptionError(
                    f"Groq transcription timed out for {path.name}."
                ) from exc
            time.sleep(min(30.0, 2**attempt + random.uniform(0.2, 0.8)))
            continue
        except httpx.RequestError as exc:
            if attempt >= TRANSCRIPTION_RETRIES:
                raise TranscriptionError(
                    f"Could not connect to Groq transcription for {path.name}: {exc}"
                ) from exc
            time.sleep(min(30.0, 2**attempt + random.uniform(0.2, 0.8)))
            continue

        if response.status_code in {401, 403}:
            raise TranscriptionError(
                "Groq rejected the transcription request. Check the backend GROQ_API_KEY."
            )
        if response.status_code == 413:
            raise TranscriptionError(
                f"Groq rejected audio chunk {path.name} as too large. "
                "Reduce AUDIO_CHUNK_SECONDS and try again."
            )
        if response.status_code == 429 or response.status_code >= 500:
            if attempt >= TRANSCRIPTION_RETRIES:
                raise TranscriptionError(
                    f"Groq transcription failed after {attempt + 1} attempt(s) "
                    f"(HTTP {response.status_code}): {_error_detail(response)}"
                )
            time.sleep(_retry_delay(response, attempt))
            continue
        if not response.is_success:
            raise TranscriptionError(
                f"Groq transcription failed (HTTP {response.status_code}): "
                f"{_error_detail(response)}"
            )

        try:
            payload = response.json()
        except ValueError as exc:
            raise TranscriptionError("Groq returned invalid transcription JSON.") from exc
        text = payload.get("text") if isinstance(payload, dict) else None
        if not isinstance(text, str):
            raise TranscriptionError("Groq returned no transcript for the audio chunk.")
        return text.strip()

    raise TranscriptionError(f"Groq transcription failed for {path.name}.")


def transcribe_chunk(chunk_path: str, language: str = "english") -> str:
    """Transcribe one audio chunk through Groq's hosted Whisper endpoint."""
    path = Path(chunk_path)
    if not path.is_file() or path.stat().st_size == 0:
        raise FileNotFoundError(f"Audio chunk is missing or empty: {path}")
    timeout = httpx.Timeout(TRANSCRIPTION_TIMEOUT_SECONDS, connect=15.0)
    with httpx.Client(timeout=timeout) as client:
        return _transcribe_with_client(client, path, language)


def transcribe_all(
    chunks: list[str],
    language: str = "english",
    progress_callback: Callable[[int, int], None] | None = None,
) -> str:
    """Transcribe chunks sequentially and preserve their source order."""
    if not chunks:
        raise ValueError("No audio chunks were provided for transcription.")

    timeout = httpx.Timeout(TRANSCRIPTION_TIMEOUT_SECONDS, connect=15.0)
    transcriptions: list[str] = []
    total = len(chunks)
    with httpx.Client(timeout=timeout) as client:
        for index, chunk in enumerate(chunks, start=1):
            path = Path(chunk)
            if not path.is_file() or path.stat().st_size == 0:
                raise FileNotFoundError(f"Audio chunk is missing or empty: {path}")
            print(f"Transcribing audio chunk {index}/{total}.", flush=True)
            try:
                text = _transcribe_with_client(client, path, language)
            except TranscriptionError as exc:
                raise TranscriptionError(
                    f"Transcription failed for audio chunk {index}/{total} "
                    f"({path.name}): {exc}"
                ) from exc
            if text:
                transcriptions.append(text)
            if progress_callback is not None:
                progress_callback(index, total)

    if not transcriptions:
        raise TranscriptionError("Groq completed, but no speech was detected.")
    print("Hosted transcription completed.", flush=True)
    return " ".join(transcriptions).strip()


def transcribe_media(
    source_path: str,
    output_dir: str,
    language: str = "english",
    progress_callback: Callable[[int, int], None] | None = None,
) -> tuple[str, float]:
    """Extract, transcribe, and delete one audio chunk at a time."""
    duration = get_audio_duration(source_path)
    if duration > MAX_AUDIO_DURATION_SECONDS:
        raise TranscriptionError(
            f"Media exceeds the {MAX_AUDIO_DURATION_SECONDS // 60}-minute duration limit."
        )

    total = audio_chunk_count(duration, DEFAULT_CHUNK_SECONDS)
    timeout = httpx.Timeout(TRANSCRIPTION_TIMEOUT_SECONDS, connect=15.0)
    transcriptions: list[str] = []
    with httpx.Client(timeout=timeout) as client:
        for index in range(total):
            start_seconds = index * DEFAULT_CHUNK_SECONDS
            chunk_duration = min(
                DEFAULT_CHUNK_SECONDS,
                max(1, math.ceil(duration - start_seconds)),
            )
            chunk_path = Path(output_dir) / f"audio_chunk_{index:04d}.wav"
            try:
                extract_audio_chunk(
                    source_path,
                    chunk_path,
                    start_seconds,
                    chunk_duration,
                )
                print(f"Transcribing audio chunk {index + 1}/{total}.", flush=True)
                text = _transcribe_with_client(client, chunk_path, language)
            except TranscriptionError as exc:
                raise TranscriptionError(
                    f"Transcription failed for audio chunk {index + 1}/{total}: {exc}"
                ) from exc
            finally:
                chunk_path.unlink(missing_ok=True)
            if text:
                transcriptions.append(text)
            if progress_callback is not None:
                progress_callback(index + 1, total)

    if not transcriptions:
        raise TranscriptionError("Groq completed, but no speech was detected.")
    return " ".join(transcriptions).strip(), duration
