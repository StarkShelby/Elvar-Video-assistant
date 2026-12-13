"""ELVAR FastAPI backend. Single active media job per process for RAM/TPM protection."""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

load_dotenv()

from auth_service import SESSION_COOKIE_NAME, _get_user_from_token, router as auth_router
from core import database
from core.extractor import extract_all_insights
from core.rag_engine import answer_with_context
from core.summarize import generate_title, summarize
from core.transcriber import transcribe_media
from utils.supadata_client import (
    fetch_youtube_title,
    fetch_youtube_transcript,
    is_youtube_url,
)

ALLOWED_EXTENSIONS = {".mp4", ".mp3", ".wav", ".mov", ".m4a", ".webm", ".ogg", ".flac"}
MAX_UPLOAD_BYTES = max(
    1,
    int(os.getenv("MAX_UPLOAD_BYTES", str(100 * 1024 * 1024))),
)
MAX_ACTIVE_JOBS = 1  # Increase only after measuring Render RAM and provider quotas.

DATA_DIR = Path(os.getenv("ELVAR_DATA_DIR", "data")).expanduser()
SESSIONS_ROOT = Path(os.getenv("ELVAR_SESSIONS_DIR", "download/sessions")).expanduser()
SESSIONS_FILE = DATA_DIR / "sessions.json"
DATA_DIR.mkdir(parents=True, exist_ok=True)
SESSIONS_ROOT.mkdir(parents=True, exist_ok=True)

STAGES = {
    1: "Downloading media",
    2: "Extracting audio",
    3: "Transcribing audio",
    4: "Generating summary",
    5: "Extracting insights",
    6: "Indexing transcript chunks",
    7: "Preparing transcript search",
    8: "Completed",
}

app = FastAPI(title="Elvar Backend", version="1.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://elvar-video-assistant.vercel.app",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(auth_router)

_job_slot = threading.BoundedSemaphore(MAX_ACTIVE_JOBS)

if os.getenv("RENDER") and not database.uses_postgres():
    raise RuntimeError("DATABASE_URL is required on Render for persistent PostgreSQL storage.")


def require_authenticated_user(
    elvar_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict:
    user = _get_user_from_token(elvar_session)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in to access your videos.")
    return user


def _load_sessions() -> None:
    if database.uses_postgres():
        database.mark_interrupted_sessions_failed()
        return
    if not SESSIONS_FILE.exists():
        database.mark_interrupted_sessions_failed()
        return
    try:
        saved = json.loads(SESSIONS_FILE.read_text(encoding="utf-8"))
        if isinstance(saved, dict):
            for sid, item in saved.items():
                if not isinstance(item, dict):
                    continue
                if item.get("status") in {"queued", "processing"}:
                    item["status"] = "failed"
                    item["error"] = "Server restarted before processing finished. Please submit again."
                    item["finished_at"] = time.time()
                item.setdefault("session_id", sid)
                database.create_session(item, only_if_missing=True)
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Could not restore sessions: {exc}")
    database.mark_interrupted_sessions_failed()


def _update_session(session_id: str, **fields) -> None:
    database.update_session(session_id, **fields)


def _owned_session(
    session_id: str,
    user: dict,
    *,
    include_transcript: bool = False,
) -> dict:
    item = database.get_session(session_id, include_transcript=include_transcript)
    if not item or item.get("owner_id") != user.get("id"):
        raise HTTPException(status_code=404, detail="Video session not found.")
    return item


def _run_video_pipeline(session_id: str, source_type: str, source_value: str, language: str) -> None:
    session_dir = SESSIONS_ROOT / session_id
    session = database.get_session(session_id, include_transcript=False)
    source_label = session.get("source_label") if session else None

    try:
        session_dir.mkdir(parents=True, exist_ok=True)
        if source_type == "youtube":
            source_title = fetch_youtube_title(source_value)
            if source_title:
                _update_session(session_id, title=source_title)
            _update_session(
                session_id, status="processing", stage=1,
                stage_label="Fetching transcript",
                stage_detail="Fetching transcript from Supadata...",
            )
            transcript, duration = fetch_youtube_transcript(source_value, language=language)
            _update_session(session_id, duration_seconds=duration)
        else:
            source_title = Path(source_label or source_value).stem
            if source_title:
                _update_session(session_id, title=source_title)
            _update_session(
                session_id, status="processing", stage=1,
                stage_label=STAGES[1], stage_detail="Validating uploaded media...",
            )
            _update_session(
                session_id, stage=2, stage_label=STAGES[2],
                stage_detail="Checking media duration and preparing one audio chunk at a time...",
            )
            _update_session(
                session_id, stage=3, stage_label=STAGES[3],
                stage_detail="Transcribing audio chunks sequentially with Groq...",
            )
            transcript, duration = transcribe_media(
                source_value,
                str(session_dir),
                language=language,
                progress_callback=lambda completed, total: _update_session(
                    session_id,
                    stage_detail=f"Transcribed audio chunk {completed}/{total} with Groq...",
                ),
            )
            _update_session(session_id, duration_seconds=round(duration, 2))

        if not transcript or not transcript.strip():
            raise RuntimeError("No transcript was produced for this media.")

        _update_session(
            session_id, stage=4, stage_label=STAGES[4],
            stage_detail="Generating title and executive summary...",
        )
        title = source_title or generate_title(transcript)
        summary = summarize(transcript)
        _update_session(session_id, title=title)

        _update_session(
            session_id, stage=5, stage_label=STAGES[5],
            stage_detail="Extracting action items, decisions and open questions in one LLM request...",
        )
        insights = extract_all_insights(transcript)

        _update_session(
            session_id, stage=6, stage_label=STAGES[6],
            stage_detail="Splitting transcript into searchable passages...",
        )
        chunk_count = database.index_transcript(
            session_id,
            transcript,
            progress_callback=lambda stored, total: _update_session(
                session_id,
                stage_detail=f"Stored {stored}/{total} searchable transcript chunks...",
            ),
        )

        _update_session(
            session_id, stage=7, stage_label=STAGES[7],
            stage_detail=f"PostgreSQL full-text search is ready for {chunk_count} transcript chunks.",
        )

        _update_session(
            session_id, status="completed", stage=8, stage_label=STAGES[8],
            stage_detail="All insights and RAG chat are ready.", progress=100,
            finished_at=time.time(),
            results={
                "title": title,
                "transcript": transcript,
                "summary": summary,
                "action_items": insights["action_items"],
                "key_decisions": insights["key_decisions"],
                "open_questions": insights["open_questions"],
            },
        )
    except Exception as exc:
        print(f"ELVAR job {session_id} failed: {type(exc).__name__}: {exc}")
        _update_session(
            session_id, status="failed",
            error=str(exc) or "An unexpected error occurred during processing.",
            finished_at=time.time(),
        )
    finally:
        _job_slot.release()
        shutil.rmtree(session_dir, ignore_errors=True)


class ChatRequest(BaseModel):
    question: str = Field(min_length=1, max_length=2000)


@app.get("/")
def home():
    return {"message": "Welcome to ELVAR API"}


@app.get("/api/health")
def health_check():
    persistent_database = database.uses_postgres()
    return {
        "status": "ok",
        "service": "elvar-backend",
        "transcription_provider": "Groq hosted",
        "transcription_model": os.getenv(
            "GROQ_TRANSCRIPTION_MODEL",
            "whisper-large-v3-turbo",
        ),
        "local_ml_models_loaded": False,
        "groq_model": os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
        "groq_configured": bool(os.getenv("GROQ_API_KEY")),
        "supadata_configured": bool(os.getenv("SUPADATA_API_KEY")),
        "active_job_limit": MAX_ACTIVE_JOBS,
        "storage": {
            "backend": "postgresql" if persistent_database else "local-sqlite",
            "persistent": persistent_database,
            "database_configured": persistent_database,
            "data_dir_writable": os.access(DATA_DIR, os.W_OK),
            "sessions_dir_writable": os.access(SESSIONS_ROOT, os.W_OK),
        },
    }


@app.get("/api/sessions")
def list_sessions(current_user: dict = Depends(require_authenticated_user)):
    items = database.list_sessions(current_user["id"])
    sessions = []
    for item in items:
        results = item.get("results")
        summary = results.get("summary") if isinstance(results, dict) else None
        summary_preview = " ".join(summary.split())[:180] if isinstance(summary, str) else ""
        sessions.append({
            "session_id": item["session_id"], "status": item["status"], "stage": item["stage"],
            "stage_label": item["stage_label"], "title": item.get("title") or item.get("source_label"),
            "source_type": item.get("source_type"), "source_label": item.get("source_label"),
            "language": item.get("language", "english"), "duration_seconds": item.get("duration_seconds"),
            "created_at": item.get("created_at"), "error": item.get("error"),
            "summary_preview": summary_preview,
        })
    return {"sessions": sessions}


@app.post("/api/process")
async def process_video(
    current_user: dict = Depends(require_authenticated_user),
    youtube_url: Optional[str] = Form(default=None),
    language: str = Form(default="english"),
    file: Optional[UploadFile] = File(default=None),
):
    lang = (language or "english").strip().lower()
    if lang not in {"english", "hinglish"}:
        raise HTTPException(status_code=400, detail="Language must be 'english' or 'hinglish'.")
    has_file = file is not None and bool(file.filename)
    url = (youtube_url or "").strip()
    if has_file == bool(url):
        raise HTTPException(status_code=400, detail="Provide either one YouTube URL or one media file.")
    if not _job_slot.acquire(blocking=False):
        raise HTTPException(
            status_code=429,
            detail="ELVAR is processing another video. Please try again after it finishes.",
            headers={"Retry-After": "30"},
        )

    sid = uuid.uuid4().hex[:12]
    folder = SESSIONS_ROOT / sid
    try:
        folder.mkdir(parents=True, exist_ok=True)
        if has_file:
            extension = Path(file.filename).suffix.lower()
            if extension not in ALLOWED_EXTENSIONS:
                raise HTTPException(status_code=400, detail=f"Unsupported file format: {extension}")
            filename = Path(file.filename).name
            destination = folder / filename
            total = 0
            try:
                with destination.open("wb") as out:
                    while True:
                        part = await file.read(1024 * 1024)
                        if not part:
                            break
                        total += len(part)
                        if total > MAX_UPLOAD_BYTES:
                            raise HTTPException(status_code=413, detail="Uploaded file exceeds configured size limit.")
                        out.write(part)
            finally:
                await file.close()
            source_type, source_value, source_label = "file", str(destination), filename
        else:
            if not is_youtube_url(url):
                raise HTTPException(status_code=400, detail="Provide a valid YouTube video URL.")
            source_type, source_value, source_label = "youtube", url, url

        now = time.time()
        database.create_session(
            {
                "session_id": sid,
                "owner_id": current_user["id"],
                "status": "queued",
                "stage": 1,
                "stage_label": STAGES[1],
                "stage_detail": "Queued for processing...",
                "progress": None,
                "error": None,
                "title": None,
                "source_type": source_type,
                "source_label": source_label,
                "language": lang,
                "duration_seconds": None,
                "created_at": datetime.now(timezone.utc).isoformat(),
                "created_ts": now,
                "started_at": now,
                "finished_at": None,
                "results": None,
            }
        )

        worker = threading.Thread(
            target=_run_video_pipeline, args=(sid, source_type, source_value, lang),
            daemon=True, name=f"elvar-{sid}",
        )
        worker.start()
        return {"session_id": sid, "status": "queued"}
    except Exception:
        _job_slot.release()
        shutil.rmtree(folder, ignore_errors=True)
        raise


@app.get("/api/process/{session_id}/status")
def get_process_status(session_id: str, current_user: dict = Depends(require_authenticated_user)):
    item = _owned_session(session_id, current_user)
    end = item.get("finished_at") or time.time()
    return {
        "session_id": item["session_id"], "status": item["status"], "stage": item["stage"],
        "stage_label": item["stage_label"], "stage_detail": item.get("stage_detail"),
        "progress": item.get("progress"), "error": item.get("error"), "title": item.get("title"),
        "source_type": item.get("source_type"), "source_label": item.get("source_label"),
        "elapsed_seconds": max(0, round(end - item.get("started_at", end), 1)),
    }


@app.get("/api/process/{session_id}/results")
def get_process_results(session_id: str, current_user: dict = Depends(require_authenticated_user)):
    item = _owned_session(session_id, current_user, include_transcript=True)
    if item["status"] == "failed":
        raise HTTPException(status_code=409, detail=item.get("error") or "Video processing failed.")
    if item["status"] != "completed" or not item.get("results"):
        raise HTTPException(status_code=409, detail="Video processing is still in progress.")
    result = item["results"]
    return {
        "session_id": item["session_id"], **result,
        "source_type": item.get("source_type"), "source_label": item.get("source_label"),
        "language": item.get("language", "english"), "created_at": item.get("created_at"),
        "duration_seconds": item.get("duration_seconds"),
    }


@app.post("/api/chat/{session_id}")
async def chat_with_video(
    session_id: str, payload: ChatRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    question = (payload.question or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")
    item = _owned_session(session_id, current_user)
    if item["status"] != "completed":
        raise HTTPException(status_code=409, detail="Video must finish processing before chatting.")
    started = time.time()
    try:
        passages = await asyncio.to_thread(
            database.search_transcript_chunks,
            session_id,
            question,
        )
    except Exception as exc:
        print(f"Transcript search failed for session {session_id}: {type(exc).__name__}")
        raise HTTPException(status_code=503, detail="Transcript search storage is unavailable.") from exc
    try:
        answer = await asyncio.to_thread(answer_with_context, question, passages)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc) or "AI answer generation failed.")
    created_at = datetime.now(timezone.utc).isoformat()
    try:
        database.add_chat_exchange(session_id, question, answer, created_at)
    except Exception as exc:
        print(f"Chat history save failed for session {session_id}: {type(exc).__name__}")
        raise HTTPException(status_code=503, detail="Could not save chat history.") from exc
    return {"answer": answer, "elapsed_seconds": round(time.time() - started, 2)}


@app.get("/api/chat/{session_id}/history")
def get_chat_history(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    _owned_session(session_id, current_user)
    return {"messages": database.list_chat_messages(session_id)}


@app.delete("/api/chat/{session_id}/history")
def delete_chat_history(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    _owned_session(session_id, current_user)
    database.clear_chat_messages(session_id)
    return {"status": "ok"}


database.init_video_schema()
_load_sessions()
