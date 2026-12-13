"""Disk-based FFmpeg audio preparation without loading full media into RAM."""

from __future__ import annotations

import os
import math
import shutil
import subprocess
from pathlib import Path
from urllib.parse import urlparse


DOWNLOAD_DIRECTORY = Path(os.getenv("DOWNLOAD_DIRECTORY", "download"))
AUDIO_SAMPLE_RATE = 16_000
AUDIO_CHANNELS = 1
DEFAULT_CHUNK_SECONDS = max(60, int(os.getenv("AUDIO_CHUNK_SECONDS", "480")))
MAX_AUDIO_CHUNK_BYTES = 24_000_000
MAX_AUDIO_DURATION_SECONDS = max(
    60,
    int(os.getenv("MAX_AUDIO_DURATION_SECONDS", "10800")),
)


class AudioProcessingError(RuntimeError):
    """Raised when an input cannot be prepared for hosted transcription."""


def _is_http_url(value: str) -> bool:
    parsed = urlparse(value.strip())
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def _binary(name: str) -> str:
    configured = os.getenv(f"{name.upper()}_PATH")
    binary = configured or shutil.which(name)
    if not binary:
        raise AudioProcessingError(
            f"{name} is not installed or is not available on PATH."
        )
    return binary


def _run(command: list[str], timeout: float) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(
            command,
            check=False,
            capture_output=True,
            text=True,
            timeout=timeout,
        )
    except subprocess.TimeoutExpired as exc:
        raise AudioProcessingError(
            "Audio preparation exceeded its time limit."
        ) from exc
    except OSError as exc:
        raise AudioProcessingError("Could not start FFmpeg for audio preparation.") from exc
    if result.returncode:
        detail = (result.stderr or "").strip()[-1200:]
        raise AudioProcessingError(
            f"FFmpeg could not prepare the media: {detail or 'unknown FFmpeg error'}"
        )
    return result


def get_audio_duration(source_path: str | os.PathLike) -> float:
    source = Path(source_path)
    if not source.is_file():
        raise AudioProcessingError(f"Uploaded media was not found: {source}")
    result = _run(
        [
            _binary("ffprobe"),
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(source),
        ],
        timeout=30,
    )
    try:
        duration = float(result.stdout.strip())
    except ValueError as exc:
        raise AudioProcessingError(
            "Could not determine the uploaded media duration."
        ) from exc
    if duration <= 0:
        raise AudioProcessingError("The uploaded media contains no usable audio.")
    return duration


def convert_to_wav(
    input_path: str | os.PathLike,
    output_dir: str | os.PathLike | None = None,
) -> str:
    """Convert media to mono 16 kHz WAV directly on disk."""
    source = Path(input_path)
    duration = get_audio_duration(source)
    if duration > MAX_AUDIO_DURATION_SECONDS:
        raise AudioProcessingError(
            f"Media exceeds the {MAX_AUDIO_DURATION_SECONDS // 60}-minute duration limit."
        )
    target_dir = Path(output_dir) if output_dir is not None else source.parent
    target_dir.mkdir(parents=True, exist_ok=True)
    output = target_dir / f"{source.stem}_converted.wav"
    _run(
        [
            _binary("ffmpeg"),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(source),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            str(AUDIO_CHANNELS),
            "-ar",
            str(AUDIO_SAMPLE_RATE),
            "-c:a",
            "pcm_s16le",
            str(output),
        ],
        timeout=1800,
    )
    if not output.is_file() or output.stat().st_size == 0:
        raise AudioProcessingError("Audio conversion failed: no WAV file was produced.")
    return str(output)


def prepare_audio_chunks(
    source_path: str | os.PathLike,
    output_dir: str | os.PathLike | None = None,
    chunk_seconds: int = DEFAULT_CHUNK_SECONDS,
) -> tuple[list[str], float]:
    """Probe and split a media file into ordered, small WAV files on disk."""
    source = Path(source_path)
    if not isinstance(chunk_seconds, int) or chunk_seconds <= 0:
        raise ValueError("chunk_seconds must be a positive integer.")
    duration = get_audio_duration(source)
    if duration > MAX_AUDIO_DURATION_SECONDS:
        raise AudioProcessingError(
            f"Media exceeds the {MAX_AUDIO_DURATION_SECONDS // 60}-minute duration limit."
        )

    target_dir = Path(output_dir) if output_dir is not None else source.parent
    target_dir.mkdir(parents=True, exist_ok=True)
    pattern = target_dir / "audio_chunk_%04d.wav"
    _run(
        [
            _binary("ffmpeg"),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-i",
            str(source),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            str(AUDIO_CHANNELS),
            "-ar",
            str(AUDIO_SAMPLE_RATE),
            "-c:a",
            "pcm_s16le",
            "-f",
            "segment",
            "-segment_time",
            str(chunk_seconds),
            "-reset_timestamps",
            "1",
            "-segment_format",
            "wav",
            str(pattern),
        ],
        timeout=1800,
    )
    chunks = sorted(target_dir.glob("audio_chunk_*.wav"))
    if not chunks or any(path.stat().st_size == 0 for path in chunks):
        raise AudioProcessingError("Audio splitting failed: no usable chunks were produced.")
    return [str(path) for path in chunks], duration


def audio_chunk_count(duration: float, chunk_seconds: int = DEFAULT_CHUNK_SECONDS) -> int:
    if duration <= 0 or chunk_seconds <= 0:
        raise ValueError("Duration and chunk_seconds must be positive.")
    return math.ceil(duration / chunk_seconds)


def extract_audio_chunk(
    source_path: str | os.PathLike,
    output_path: str | os.PathLike,
    start_seconds: int,
    duration_seconds: int,
) -> str:
    """Extract one normalized WAV chunk to disk, keeping peak disk use bounded."""
    source = Path(source_path)
    output = Path(output_path)
    if not source.is_file():
        raise AudioProcessingError(f"Uploaded media was not found: {source}")
    if start_seconds < 0 or duration_seconds <= 0:
        raise ValueError("Audio chunk start and duration are invalid.")
    output.parent.mkdir(parents=True, exist_ok=True)
    _run(
        [
            _binary("ffmpeg"),
            "-nostdin",
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-ss",
            str(start_seconds),
            "-i",
            str(source),
            "-t",
            str(duration_seconds),
            "-map",
            "0:a:0",
            "-vn",
            "-ac",
            str(AUDIO_CHANNELS),
            "-ar",
            str(AUDIO_SAMPLE_RATE),
            "-c:a",
            "pcm_s16le",
            str(output),
        ],
        timeout=max(120, duration_seconds * 3),
    )
    if not output.is_file() or output.stat().st_size == 0:
        raise AudioProcessingError("Audio chunk extraction produced no usable WAV data.")
    if output.stat().st_size > MAX_AUDIO_CHUNK_BYTES:
        output.unlink(missing_ok=True)
        raise AudioProcessingError(
            "An extracted audio chunk exceeds the hosted transcription size limit. "
            "Reduce AUDIO_CHUNK_SECONDS and try again."
        )
    return str(output)


def chunk_audio(
    wav_path: str | os.PathLike,
    chunk_minutes: int = 8,
) -> list[str]:
    """Split an existing WAV file into ordered chunks without decoding it in Python."""
    if not isinstance(chunk_minutes, int) or chunk_minutes <= 0:
        raise ValueError("chunk_minutes must be a positive integer.")
    chunks, _ = prepare_audio_chunks(
        wav_path,
        output_dir=Path(wav_path).parent / "chunks",
        chunk_seconds=chunk_minutes * 60,
    )
    return chunks


def process_input(
    source: str,
    output_dir: str | os.PathLike = DOWNLOAD_DIRECTORY,
) -> list[str]:
    """Prepare a local media file; remote URLs use the Supadata transcript client."""
    if _is_http_url(source):
        raise AudioProcessingError(
            "Remote video URLs must be transcribed with the Supadata transcript client."
        )
    chunks, _ = prepare_audio_chunks(source, output_dir=output_dir)
    return chunks


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Prepare uploaded media for transcription.")
    parser.add_argument("source", help="Local audio/video file path")
    args = parser.parse_args()
    print(process_input(args.source))
