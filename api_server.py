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
from typing import Dict, Optional

from dotenv import load_dotenv
from fastapi import Cookie, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from pydub import AudioSegment

from auth_service import SESSION_COOKIE_NAME, _get_user_from_token, router as auth_router
from core.extractor import extract_all_insights
from core.rag_engine import ask_question, create_rag_chain, load_rag_chain
from core.summarize import generate_title, summarize
from core.transcriber import transcribe_all
from core.vector_store import build_vector_store, get_retriever
from utils.audio_processor import chunk_audio, convert_to_wav
from utils.supadata_client import fetch_youtube_transcript, is_youtube_url

load_dotenv()

ALLOWED_EXTENSIONS = {".mp4", ".mp3", ".wav", ".mov", ".m4a", ".webm", ".ogg", ".flac"}
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(2 * 1024 * 1024 * 1024)))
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
    6: "Creating vector embeddings",
    7: "Building searchable knowledge base",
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

_store_lock = threading.RLock()
_sessions: Dict[str, dict] = {}
_rag_chains: Dict[str, object] = {}
_job_slot = threading.BoundedSemaphore(MAX_ACTIVE_JOBS)


def require_authenticated_user(
    elvar_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict:
    user = _get_user_from_token(elvar_session)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in to access your videos.")
    return user


def _persist_sessions() -> None:
    try:
        temp = SESSIONS_FILE.with_suffix(".tmp")
        with temp.open("w", encoding="utf-8") as stream:
            json.dump(_sessions, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        temp.replace(SESSIONS_FILE)
    except OSError as exc:
        print(f"Session persistence warning: {exc}")


def _load_sessions() -> None:
    if not SESSIONS_FILE.exists():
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
                _sessions[sid] = item
    except (OSError, json.JSONDecodeError) as exc:
        print(f"Could not restore sessions: {exc}")


def _update_session(session_id: str, **fields) -> None:
    with _store_lock:
        if session_id in _sessions:
            _sessions[session_id].update(fields)
            _persist_sessions()


def _owned_session(session_id: str, user: dict) -> dict:
    with _store_lock:
        item = _sessions.get(session_id)
        item = dict(item) if item else None
    if not item or item.get("owner_id") != user.get("id"):
        raise HTTPException(status_code=404, detail="Video session not found.")
    return item


def _run_video_pipeline(session_id: str, source_type: str, source_value: str, language: str) -> None:
    session_dir = SESSIONS_ROOT / session_id
    session_dir.mkdir(parents=True, exist_ok=True)
    collection_name = f"vidora_{session_id}"

    try:
        if source_type == "youtube":
            _update_session(
                session_id, status="processing", stage=1,
                stage_label="Fetching transcript",
                stage_detail="Fetching transcript from Supadata...",
            )
            transcript, duration = fetch_youtube_transcript(source_value, language=language)
            _update_session(session_id, duration_seconds=duration)
        else:
            _update_session(
                session_id, status="processing", stage=1,
                stage_label=STAGES[1], stage_detail="Validating uploaded media...",
            )
            _update_session(
                session_id, stage=2, stage_label=STAGES[2],
                stage_detail="Converting media to mono 16kHz WAV...",
            )
            wav_path = convert_to_wav(source_value)
            audio = AudioSegment.from_wav(wav_path)
            duration = round(len(audio) / 1000, 2)
            del audio
            chunks = chunk_audio(wav_path)
            _update_session(session_id, duration_seconds=duration)
            _update_session(
                session_id, stage=3, stage_label=STAGES[3],
                stage_detail=f"Transcribing {len(chunks)} audio chunk(s) with Whisper...",
            )
            transcript = transcribe_all(chunks, language=language)
            for path in chunks:
                try:
                    Path(path).unlink(missing_ok=True)
                except OSError:
                    pass

        if not transcript or not transcript.strip():
            raise RuntimeError("No transcript was produced for this media.")

        _update_session(
            session_id, stage=4, stage_label=STAGES[4],
            stage_detail="Generating title and executive summary...",
        )
        title = generate_title(transcript)
        summary = summarize(transcript)
        _update_session(session_id, title=title)

        _update_session(
            session_id, stage=5, stage_label=STAGES[5],
            stage_detail="Extracting action items, decisions and open questions in one LLM request...",
        )
        insights = extract_all_insights(transcript)

        _update_session(
            session_id, stage=6, stage_label=STAGES[6],
            stage_detail="Loading the multilingual embedding model (the first run may download it)...",
        )
        vector_store = build_vector_store(
            transcript,
            collection_name=collection_name,
            progress_callback=lambda embedded, total: _update_session(
                session_id,
                stage_detail=f"Embedded {embedded}/{total} transcript chunks...",
            ),
        )

        _update_session(
            session_id, stage=7, stage_label=STAGES[7],
            stage_detail="Configuring session-isolated ChromaDB retriever...",
        )
        retriever = get_retriever(vector_store, k=4)
        chain = create_rag_chain(retriever)
        with _store_lock:
            _rag_chains[session_id] = chain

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


class ChatRequest(BaseModel):
    question: str


@app.get("/")
def home():
    return {"message": "Welcome to ELVAR API"}


@app.get("/api/health")
def health_check():
    return {
        "status": "ok",
        "service": "elvar-backend",
        "whisper_model": os.getenv("WHISPER_MODEL", "small"),
        "groq_model": os.getenv("GROQ_MODEL", "openai/gpt-oss-20b"),
        "groq_configured": bool(os.getenv("GROQ_API_KEY")),
        "supadata_configured": bool(os.getenv("SUPADATA_API_KEY")),
        "active_job_limit": MAX_ACTIVE_JOBS,
        "storage": {
            "data_dir_writable": os.access(DATA_DIR, os.W_OK),
            "sessions_dir_writable": os.access(SESSIONS_ROOT, os.W_OK),
        },
    }


@app.get("/api/sessions")
def list_sessions(current_user: dict = Depends(require_authenticated_user)):
    with _store_lock:
        items = [dict(x) for x in _sessions.values() if x.get("owner_id") == current_user["id"]]
    items.sort(key=lambda x: x.get("created_ts", 0), reverse=True)
    return {"sessions": [{
        "session_id": x["session_id"], "status": x["status"], "stage": x["stage"],
        "stage_label": x["stage_label"], "title": x.get("title") or x.get("source_label"),
        "source_type": x.get("source_type"), "source_label": x.get("source_label"),
        "language": x.get("language", "english"), "duration_seconds": x.get("duration_seconds"),
        "created_at": x.get("created_at"), "error": x.get("error"),
    } for x in items]}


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
    folder.mkdir(parents=True, exist_ok=True)
    try:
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
        with _store_lock:
            _sessions[sid] = {
                "session_id": sid, "owner_id": current_user["id"], "status": "queued",
                "stage": 1, "stage_label": STAGES[1], "stage_detail": "Queued for processing...",
                "progress": None, "error": None, "title": None,
                "source_type": source_type, "source_label": source_label, "language": lang,
                "duration_seconds": None, "created_at": datetime.now(timezone.utc).isoformat(),
                "created_ts": now, "started_at": now, "finished_at": None, "results": None,
            }
            _persist_sessions()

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
    item = _owned_session(session_id, current_user)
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
    with _store_lock:
        chain = _rag_chains.get(session_id)
    if chain is None:
        try:
            chain = await asyncio.to_thread(load_rag_chain, f"vidora_{session_id}")
            with _store_lock:
                _rag_chains[session_id] = chain
        except Exception as exc:
            print(f"Could not load RAG chain: {exc}")
            raise HTTPException(status_code=500, detail="Failed to load vector store for this session.")
    started = time.time()
    try:
        answer = await asyncio.to_thread(ask_question, chain, question)
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc) or "AI answer generation failed.")
    return {"answer": answer, "elapsed_seconds": round(time.time() - started, 2)}


_load_sessions()
