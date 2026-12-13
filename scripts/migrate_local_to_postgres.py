"""Copy local SQLite authentication and session data into DATABASE_URL."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv

load_dotenv()

from auth_service import init_auth_db
from core import database


def migrate() -> tuple[int, int]:
    if not database.uses_postgres():
        raise RuntimeError("Set DATABASE_URL to the destination PostgreSQL database first.")

    auth_db_path = database.AUTH_DB_PATH
    sessions_file = Path(os.getenv("ELVAR_DATA_DIR", "data")).expanduser() / "sessions.json"
    if not auth_db_path.is_file():
        raise FileNotFoundError(f"Local authentication database not found: {auth_db_path}")

    init_auth_db()
    database.init_video_schema()
    user_ids: dict[int, int] = {}

    with sqlite3.connect(str(auth_db_path)) as local:
        local.row_factory = sqlite3.Row
        users = local.execute(
            """
            SELECT id, email, name, avatar_url, password_hash, provider, provider_id, created_at
            FROM users
            ORDER BY id
            """
        ).fetchall()
        auth_sessions = local.execute(
            "SELECT token_hash, user_id, expires_at FROM auth_sessions"
        ).fetchall()

    with database.connect() as target:
        for user in users:
            row = database.execute(
                target,
                """
                INSERT INTO users
                    (id, email, name, avatar_url, password_hash, provider, provider_id, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT DO NOTHING
                RETURNING id
                """,
                tuple(user[key] for key in (
                    "id",
                    "email",
                    "name",
                    "avatar_url",
                    "password_hash",
                    "provider",
                    "provider_id",
                    "created_at",
                )),
            ).fetchone()
            if row is None:
                row = database.execute(
                    target,
                    "SELECT id FROM users WHERE email = ?",
                    (user["email"],),
                ).fetchone()
            if row is None:
                raise RuntimeError(
                    "Could not safely map every local account to PostgreSQL; "
                    "no local data was deleted."
                )
            user_ids[int(user["id"])] = int(row["id"])

        for session in auth_sessions:
            user_id = user_ids.get(int(session["user_id"]))
            if user_id is None:
                continue
            database.execute(
                target,
                """
                INSERT INTO auth_sessions(token_hash, user_id, expires_at)
                VALUES (?, ?, ?)
                ON CONFLICT(token_hash) DO NOTHING
                """,
                (session["token_hash"], user_id, session["expires_at"]),
            )

        database.execute(
            target,
            """
            SELECT setval(
                pg_get_serial_sequence('users', 'id'),
                COALESCE(MAX(id), 1),
                MAX(id) IS NOT NULL
            )
            FROM users
            """,
        )

    migrated_sessions = 0
    if sessions_file.is_file():
        saved = json.loads(sessions_file.read_text(encoding="utf-8"))
        if not isinstance(saved, dict):
            raise ValueError(f"Legacy session data is not a JSON object: {sessions_file}")
        for session_id, value in saved.items():
            if not isinstance(value, dict):
                continue
            record = dict(value)
            record.setdefault("session_id", session_id)
            owner_id = user_ids.get(int(record.get("owner_id", -1)))
            if owner_id is None:
                raise RuntimeError(
                    f"Session {session_id} has no migrated owner; "
                    "no local data was deleted."
                )
            record["owner_id"] = owner_id
            if record.get("status") in {"queued", "processing"}:
                record.update(
                    status="failed",
                    error="Server restarted before processing finished. Please submit again.",
                )
            inserted = database.create_session(record, only_if_missing=True)
            if inserted:
                migrated_sessions += 1
            results = record.get("results")
            transcript = results.get("transcript") if isinstance(results, dict) else None
            if transcript:
                existing = database.get_session(
                    session_id,
                    include_transcript=True,
                )
                existing_transcript = (
                    existing.get("results", {}).get("transcript")
                    if existing and isinstance(existing.get("results"), dict)
                    else None
                )
                if existing_transcript and existing_transcript != transcript:
                    raise RuntimeError(
                        f"Session {session_id} already has a different transcript in PostgreSQL."
                    )
                expected_chunks = len(database.split_transcript(transcript))
                if (
                    inserted
                    or database.transcript_chunk_count(session_id) != expected_chunks
                ):
                    database.index_transcript(session_id, transcript)

    database.mark_interrupted_sessions_failed()
    return len(user_ids), migrated_sessions


if __name__ == "__main__":
    user_count, session_count = migrate()
    print(
        f"Migration complete: {user_count} account(s), "
        f"{session_count} session(s). Local SQLite/JSON files were left unchanged."
    )
