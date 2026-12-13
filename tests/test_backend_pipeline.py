import os
import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import httpx

from core import database, transcriber
from utils.audio_processor import extract_audio_chunk, get_audio_duration


class FakeGroqClient:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc_value, traceback):
        del exc_type, exc_value, traceback
        return False

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return next(self.responses)


class BackendPipelineTests(unittest.TestCase):
    def test_sqlite_session_index_search_and_chat_persist(self):
        with tempfile.TemporaryDirectory() as directory:
            with (
                patch.object(database, "DATABASE_URL", ""),
                patch.object(database, "AUTH_DB_PATH", Path(directory) / "test.db"),
            ):
                with database.connect() as connection:
                    database.execute(
                        connection,
                        "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT)",
                    )
                    database.execute(
                        connection,
                        "INSERT INTO users(id, email) VALUES (?, ?)",
                        (1, "test@example.com"),
                    )
                database.init_video_schema()
                database.create_session(
                    {
                        "session_id": "test-session",
                        "owner_id": 1,
                        "status": "processing",
                        "created_ts": 1,
                        "results": None,
                    }
                )

                transcript = (
                    "The team selected PostgreSQL for persistent transcript search. "
                    "The project will deploy the backend on Render."
                )
                progress = []

                def update_index_progress(done, total):
                    progress.append((done, total))
                    database.update_session(
                        "test-session",
                        stage_detail=f"{done}/{total}",
                    )

                database.index_transcript(
                    "test-session",
                    transcript,
                    progress_callback=update_index_progress,
                )
                self.assertEqual(progress, [(1, 1)])
                self.assertEqual(
                    database.search_transcript_chunks(
                        "test-session", "persistent transcript search"
                    )[0],
                    transcript,
                )

                database.update_session(
                    "test-session",
                    stage=8,
                    status="completed",
                    results={"transcript": transcript, "summary": "Persistent search."},
                )
                stored = database.get_session("test-session")
                status_record = database.get_session(
                    "test-session",
                    include_transcript=False,
                )
                self.assertEqual(stored["results"]["transcript"], transcript)
                self.assertNotIn("transcript", status_record["results"])
                self.assertEqual(stored["stage"], 8)

                database.add_chat_exchange(
                    "test-session",
                    "Which database?",
                    "PostgreSQL.",
                    "2026-01-01T00:00:00+00:00",
                )
                self.assertEqual(
                    [message["role"] for message in database.list_chat_messages("test-session")],
                    ["user", "assistant"],
                )
                database.clear_chat_messages("test-session")
                self.assertEqual(database.list_chat_messages("test-session"), [])

    def test_groq_chunks_are_sent_in_order_and_retried_without_local_model(self):
        with tempfile.TemporaryDirectory() as directory:
            paths = []
            for index in range(2):
                path = Path(directory) / f"chunk-{index}.wav"
                path.write_bytes(b"wav-data")
                paths.append(str(path))
            retry = httpx.Response(
                429,
                json={"error": {"message": "rate limited"}},
                headers={"retry-after": "1"},
                request=httpx.Request("POST", transcriber.GROQ_TRANSCRIPT_URL),
            )
            response1 = httpx.Response(
                200,
                json={"text": "first"},
                request=httpx.Request("POST", transcriber.GROQ_TRANSCRIPT_URL),
            )
            response2 = httpx.Response(
                200,
                json={"text": "second"},
                request=httpx.Request("POST", transcriber.GROQ_TRANSCRIPT_URL),
            )
            client = FakeGroqClient([retry, response1, response2])

            with (
                patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}),
                patch.object(transcriber.httpx, "Client", return_value=client),
                patch.object(transcriber.time, "sleep"),
            ):
                transcript = transcriber.transcribe_all(paths, language="hinglish")

            self.assertEqual(transcript, "first second")
            self.assertEqual(len(client.calls), 3)
            self.assertEqual(
                [call[1]["data"]["language"] for call in client.calls],
                ["hi", "hi", "hi"],
            )
            self.assertEqual(
                client.calls[0][1]["data"]["model"],
                "whisper-large-v3-turbo",
            )

    def test_hosted_media_transcription_extracts_one_chunk_then_deletes_it(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.mp4"
            source.write_bytes(b"source")
            client = FakeGroqClient([])
            chunk_paths = []

            def create_chunk(source_path, path, start, duration_seconds):
                self.assertTrue(Path(source_path).is_file())
                self.assertGreaterEqual(start, 0)
                self.assertGreater(duration_seconds, 0)
                path = Path(path)
                self.assertFalse(path.exists())
                path.write_bytes(b"one-small-wav")
                chunk_paths.append(path)
                return str(path)

            def transcribe(client_arg, path, language_arg):
                self.assertIs(client_arg, client)
                self.assertEqual(language_arg, "english")
                self.assertTrue(path.exists())
                return f"part-{len(chunk_paths)}"

            with (
                patch.dict(os.environ, {"GROQ_API_KEY": "test-key"}),
                patch.object(transcriber, "get_audio_duration", return_value=961.0),
                patch.object(transcriber, "DEFAULT_CHUNK_SECONDS", 480),
                patch.object(transcriber, "audio_chunk_count", return_value=3),
                patch.object(transcriber, "extract_audio_chunk", side_effect=create_chunk),
                patch.object(transcriber, "_transcribe_with_client", side_effect=transcribe),
                patch.object(transcriber.httpx, "Client", return_value=client),
            ):
                transcript, duration = transcriber.transcribe_media(
                    str(source), directory, language="english"
                )

            self.assertEqual(transcript, "part-1 part-2 part-3")
            self.assertEqual(duration, 961.0)
            self.assertTrue(all(not path.exists() for path in chunk_paths))

    def test_ffmpeg_extracts_normalized_audio_chunk_on_disk(self):
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "source.wav"
            with wave.open(str(source), "wb") as audio_file:
                audio_file.setnchannels(1)
                audio_file.setsampwidth(2)
                audio_file.setframerate(16_000)
                audio_file.writeframes(b"\0\0" * 16_000)

            output = Path(directory) / "chunk.wav"
            duration = get_audio_duration(source)
            extracted = extract_audio_chunk(source, output, 0, 1)

            self.assertAlmostEqual(duration, 1.0, places=1)
            self.assertTrue(Path(extracted).is_file())
            self.assertLess(Path(extracted).stat().st_size, 100_000)


if __name__ == "__main__":
    unittest.main()
