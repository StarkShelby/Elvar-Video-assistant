"""Whisper transcription utilities for ELVAR."""

from __future__ import annotations

import os
import threading
from pathlib import Path

import whisper


WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")
_model = None
_model_lock = threading.Lock()

# Whisper expects ISO language codes. Keep the app's existing English/Hindi
# behavior while also accepting common language-code spellings.
_LANGUAGE_CODES = {
    "english": "en",
    "en": "en",
    "hindi": "hi",
    "hi": "hi",
}


def load_model():
    """Load Whisper once per process, safely when requests arrive concurrently."""
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                print(f"Loading Whisper model: {WHISPER_MODEL}")
                _model = whisper.load_model(WHISPER_MODEL)
                print("Whisper model loaded successfully.")
    return _model


def _resolve_language(language: str | None) -> str | None:
    if language is None or not str(language).strip():
        return None  # Let Whisper detect the spoken language.
    normalized = str(language).strip().lower()
    if normalized in _LANGUAGE_CODES:
        return _LANGUAGE_CODES[normalized]
    # Permit other valid Whisper language names/codes rather than silently
    # forcing every non-English language to Hindi.
    return normalized


def transcribe_chunk(chunk_path: str, language: str = "english") -> str:
    """Transcribe one audio chunk and return its text."""
    path = Path(chunk_path)
    if not path.is_file() or path.stat().st_size == 0:
        raise FileNotFoundError(f"Audio chunk is missing or empty: {path}")

    model = load_model()
    result = model.transcribe(
        str(path),
        task="transcribe",
        language=_resolve_language(language),
        fp16=False,
        verbose=False,
    )
    return str(result.get("text", "")).strip()


def transcribe_all(chunks: list[str], language: str = "english") -> str:
    """Transcribe every chunk in order; fail rather than silently return partial text."""
    if not chunks:
        raise ValueError("No audio chunks were provided for transcription.")

    transcriptions: list[str] = []
    total = len(chunks)

    for index, chunk in enumerate(chunks, start=1):
        print(f"Transcribing chunk {index}/{total}")
        try:
            text = transcribe_chunk(chunk, language=language)
        except Exception as exc:
            raise RuntimeError(
                f"Transcription failed for audio chunk {index}/{total} "
                f"({Path(chunk).name}): {exc}"
            ) from exc

        if text:
            transcriptions.append(text)

    if not transcriptions:
        raise RuntimeError("Whisper completed, but no speech was detected in the audio.")

    print("Transcription completed.")
    return " ".join(transcriptions).strip()
