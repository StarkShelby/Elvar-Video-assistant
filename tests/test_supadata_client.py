import os
import unittest
from unittest.mock import patch

import httpx

from utils.supadata_client import (
    SupadataTranscriptError,
    fetch_youtube_title,
    fetch_youtube_transcript,
    is_youtube_url,
)


class FakeClient:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return None

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        status_code, payload = next(self.responses)
        return httpx.Response(
            status_code,
            json=payload,
            request=httpx.Request("GET", url),
        )


class SupadataClientTests(unittest.TestCase):
    def test_fetches_actual_youtube_title(self):
        response = httpx.Response(
            200,
            json={"title": "The Real Video Title"},
            request=httpx.Request("GET", "https://www.youtube.com/oembed"),
        )

        with patch("utils.supadata_client.httpx.get", return_value=response) as get:
            title = fetch_youtube_title("https://youtu.be/abc123")

        self.assertEqual(title, "The Real Video Title")
        self.assertEqual(
            get.call_args.kwargs["params"],
            {"url": "https://youtu.be/abc123", "format": "json"},
        )

    def test_title_lookup_falls_back_when_youtube_metadata_is_unavailable(self):
        response = httpx.Response(
            404,
            request=httpx.Request("GET", "https://www.youtube.com/oembed"),
        )

        with patch("utils.supadata_client.httpx.get", return_value=response):
            self.assertIsNone(fetch_youtube_title("https://youtu.be/abc123"))

    def test_is_youtube_url_rejects_other_hosts(self):
        self.assertTrue(is_youtube_url("https://youtu.be/abc123"))
        self.assertTrue(is_youtube_url("https://m.youtube.com/watch?v=abc123"))
        self.assertFalse(is_youtube_url("https://youtube.com.example.org/watch?v=abc123"))
        self.assertFalse(is_youtube_url("https://example.org/video"))

    def test_fetches_transcript_and_duration_from_chunks(self):
        client = FakeClient(
            [
                (
                    200,
                    {
                        "content": [
                            {"text": "First part.", "offset": 0, "duration": 1200},
                            {"text": "Second part.", "offset": 1200, "duration": 800},
                        ],
                        "lang": "en",
                    },
                )
            ]
        )

        with (
            patch.dict(os.environ, {"SUPADATA_API_KEY": "test-key"}),
            patch("utils.supadata_client.httpx.Client", return_value=client),
        ):
            transcript, duration = fetch_youtube_transcript(
                "https://youtu.be/abc123", language="english"
            )

        self.assertEqual(transcript, "First part. Second part.")
        self.assertEqual(duration, 2.0)
        self.assertEqual(client.calls[0][1]["headers"], {"x-api-key": "test-key"})
        self.assertEqual(client.calls[0][1]["params"]["lang"], "en")
        self.assertEqual(client.calls[0][1]["params"]["text"], "false")

    def test_polls_async_transcript_until_completed(self):
        client = FakeClient(
            [
                (202, {"jobId": "job-123"}),
                (200, {"status": "active"}),
                (200, {"status": "completed", "content": "Ready transcript."}),
            ]
        )

        with (
            patch.dict(os.environ, {"SUPADATA_API_KEY": "test-key"}),
            patch("utils.supadata_client.httpx.Client", return_value=client),
            patch("utils.supadata_client.time.sleep"),
        ):
            transcript, duration = fetch_youtube_transcript(
                "https://www.youtube.com/watch?v=abc123", language="hinglish"
            )

        self.assertEqual(transcript, "Ready transcript.")
        self.assertIsNone(duration)
        self.assertTrue(client.calls[1][0].endswith("/transcript/job-123"))
        self.assertEqual(client.calls[0][1]["params"]["lang"], "hi")

    def test_empty_transcript_is_reported(self):
        client = FakeClient([(200, {"content": []})])

        with (
            patch.dict(os.environ, {"SUPADATA_API_KEY": "test-key"}),
            patch("utils.supadata_client.httpx.Client", return_value=client),
        ):
            with self.assertRaisesRegex(SupadataTranscriptError, "empty transcript"):
                fetch_youtube_transcript("https://youtu.be/abc123")


if __name__ == "__main__":
    unittest.main()
