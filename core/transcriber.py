
"""Whisper transcription utilities for ELVAR with lazy model loading."""

import os
import threading
from pathlib import Path


WHISPER_MODEL = os.getenv("WHISPER_MODEL", "small")

_model = None
_model_lock = threading.Lock()

_LANGUAGE_CODES = {
    "english": "en",
    "en": "en",
    "hindi": "hi",
    "hi": "hi",
}


def load_model():
    """Load Whisper only when an uploaded audio/video file needs it."""
    global _model

    if _model is None:
        with _model_lock:
            if _model is None:
                import whisper

                print(f"Loading Whisper model: {WHISPER_MODEL}")

                _model = whisper.load_model(WHISPER_MODEL)

                print("Whisper model loaded successfully.")

    return _model


def _resolve_language(language: str | None) -> str | None:
    if language is None or not str(language).strip():
        return None

    normalized = str(language).strip().lower()

    return _LANGUAGE_CODES.get(normalized, normalized)


def transcribe_chunk(
    chunk_path: str,
    language: str = "english",
) -> str:
    """Transcribe one audio chunk."""

    path = Path(chunk_path)

    if not path.is_file() or path.stat().st_size == 0:
        raise FileNotFoundError(
            f"Audio chunk is missing or empty: {path}"
        )

    model = load_model()

    result = model.transcribe(
        str(path),
        task="transcribe",
        language=_resolve_language(language),
        fp16=False,
        verbose=False,
    )

    return str(result.get("text", "")).strip()


def transcribe_all(
    chunks: list[str],
    language: str = "english",
) -> str:
    """Transcribe all chunks in order."""

    if not chunks:
        raise ValueError("No audio chunks were provided for transcription.")

    transcriptions = []
    total = len(chunks)

    for index, chunk in enumerate(chunks, start=1):
        print(f"Transcribing chunk {index}/{total}")

        try:
            text = transcribe_chunk(chunk, language=language)

        except Exception as exc:
            raise RuntimeError(
                f"Transcription failed for audio chunk "
                f"{index}/{total} ({Path(chunk).name}): {exc}"
            ) from exc

        if text:
            transcriptions.append(text)

    if not transcriptions:
        raise RuntimeError(
            "Whisper completed, but no speech was detected."
        )

    print("Transcription completed.")

    return " ".join(transcriptions).strip()
