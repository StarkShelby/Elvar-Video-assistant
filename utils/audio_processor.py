"""Audio conversion, normalization, and chunking utilities for ELVAR."""

from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import urlparse

from pydub import AudioSegment


DOWNLOAD_DIRECTORY = Path(os.getenv("DOWNLOAD_DIRECTORY", "download"))
DOWNLOAD_DIRECTORY.mkdir(parents=True, exist_ok=True)

AUDIO_SAMPLE_RATE = 16_000
AUDIO_CHANNELS = 1
DEFAULT_CHUNK_MINUTES = 10


class AudioProcessingError(RuntimeError):
    """Raised when an input cannot be prepared for transcription."""


def _is_http_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def convert_to_wav(
    input_path: str | os.PathLike,
    output_dir: str | os.PathLike | None = None,
) -> str:
    """Convert an uploaded audio/video file to mono, 16 kHz WAV."""
    source = Path(input_path)
    if not source.is_file():
        raise AudioProcessingError(f"Uploaded file was not found: {source}")

    if output_dir is None:
        target_dir = source.parent
    else:
        target_dir = Path(output_dir)
    target_dir.mkdir(parents=True, exist_ok=True)

    output_path = target_dir / f"{source.stem}_converted.wav"

    try:
        audio = AudioSegment.from_file(str(source))
        if len(audio) == 0:
            raise AudioProcessingError("The uploaded file contains no audio.")
        audio = audio.set_channels(AUDIO_CHANNELS).set_frame_rate(AUDIO_SAMPLE_RATE)
        audio.export(str(output_path), format="wav")
    except AudioProcessingError:
        raise
    except Exception as exc:
        raise AudioProcessingError(
            "Could not read or convert this file. Make sure it is a supported audio/video "
            "format and that FFmpeg is installed on the backend."
        ) from exc

    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise AudioProcessingError("Audio conversion failed: no WAV file was produced.")
    return str(output_path)


def chunk_audio(
    wav_path: str | os.PathLike,
    chunk_minutes: int = DEFAULT_CHUNK_MINUTES,
) -> list[str]:
    """Split a WAV file into ordered chunks of at most ``chunk_minutes``."""
    source = Path(wav_path)
    if not source.is_file():
        raise AudioProcessingError(f"WAV file was not found: {source}")
    if not isinstance(chunk_minutes, int) or chunk_minutes <= 0:
        raise ValueError("chunk_minutes must be a positive integer.")

    try:
        audio = AudioSegment.from_wav(str(source))
    except Exception as exc:
        raise AudioProcessingError(f"Could not open WAV audio: {exc}") from exc

    if len(audio) == 0:
        raise AudioProcessingError("The audio is empty.")

    chunk_ms = chunk_minutes * 60 * 1000
    chunks: list[str] = []

    for index, start in enumerate(range(0, len(audio), chunk_ms)):
        segment = audio[start : start + chunk_ms]
        if len(segment) == 0:
            continue
        chunk_path = source.with_name(f"{source.stem}_chunk_{index:04d}.wav")
        try:
            segment.export(str(chunk_path), format="wav")
        except Exception as exc:
            raise AudioProcessingError(f"Could not create audio chunk {index + 1}: {exc}") from exc
        chunks.append(str(chunk_path))

    if not chunks:
        raise AudioProcessingError("No audio chunks could be created.")
    return chunks


def process_input(source: str, output_dir: str | os.PathLike = DOWNLOAD_DIRECTORY) -> list[str]:
    """Prepare uploaded audio/video and return ordered WAV chunk paths."""
    if _is_http_url(source):
        raise AudioProcessingError(
            "Remote video URLs must be transcribed with the Supadata transcript client."
        )

    print("Detected uploaded file. Converting to WAV...")
    wav_path = convert_to_wav(source, output_dir=output_dir)

    print("Chunking audio...")
    chunks = chunk_audio(wav_path)
    print(f"Audio ready - {len(chunks)} chunk(s) created.")
    return chunks


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Prepare uploaded media for transcription.")
    parser.add_argument("source", help="Local audio/video file path")
    args = parser.parse_args()
    print(process_input(args.source))
