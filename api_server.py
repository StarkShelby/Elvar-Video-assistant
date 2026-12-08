"""ELVAR FastAPI application.

This is the main API application. It imports the router defined by auth_service.py.
Do not put this file's application imports or `from auth_service import ...`
inside auth_service.py; that would create a circular import.

Render persistent-disk settings (example mount path /var/data):
    ELVAR_DATA_DIR=/var/data
    ELVAR_SESSIONS_DIR=/var/data/sessions
    AUTH_DB_PATH=/var/data/auth.db  # consumed by auth_service.py
"""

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

from core.extractor import (
    extract_action_items,
    extract_key_decisions,
    extract_questions,
)
from core.rag_engine import ask_question, create_rag_chain, load_rag_chain
from core.summarize import generate_title, summarize
from core.transcriber import transcribe_all
from core.vector_store import build_vector_store, get_retriever
from utils.audio_processor import chunk_audio, convert_to_wav, download_youtube_audio
from auth_service import (
    SESSION_COOKIE_NAME,
    _get_user_from_token,
    router as auth_router,
)


load_dotenv()


ALLOWED_EXTENSIONS = {".mp4", ".mp3", ".wav", ".mov", ".m4a", ".webm", ".ogg", ".flac"}
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(2 * 1024 * 1024 * 1024)))

# On Render, mount a persistent disk (for example at /var/data), then set:
# ELVAR_DATA_DIR=/var/data
# ELVAR_SESSIONS_DIR=/var/data/sessions
# Keep AUTH_DB_PATH in auth_service.py pointed at the same disk.
DATA_DIR = Path(os.getenv("ELVAR_DATA_DIR", "data")).expanduser()
SESSIONS_ROOT = Path(
    os.getenv("ELVAR_SESSIONS_DIR", str(Path("download") / "sessions"))
).expanduser()
SESSIONS_FILE = DATA_DIR / "sessions.json"

SESSIONS_ROOT.mkdir(parents=True, exist_ok=True)
DATA_DIR.mkdir(parents=True, exist_ok=True)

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

app = FastAPI(title="Elvar Backend", version="1.0.0")


# Vercel same-origin /api rewrites do not require browser CORS, but these
# origins allow local Vite development and direct preview-domain testing.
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


def require_authenticated_user(
    elvar_session: Optional[str] = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict:
    """Resolve the signed-in user from the HTTP-only ELVAR session cookie."""
    user = _get_user_from_token(elvar_session)
    if not user:
        raise HTTPException(status_code=401, detail="Please sign in to access your videos.")
    return user


def _get_owned_session(session_id: str, user: dict) -> dict:
    """Return a session only when it belongs to the authenticated user."""
    session = _get_session_copy(session_id)
    # Missing owner_id means this is legacy data. Do not expose it to any account.
    if not session or session.get("owner_id") != user.get("id"):
        raise HTTPException(status_code=404, detail="Video session not found.")
    return session

_store_lock = threading.Lock()
_sessions: Dict[str, dict] = {}
_rag_chains: Dict[str, object] = {}


def _load_persisted_sessions() -> None:
    if not SESSIONS_FILE.exists():
        return
    try:
        raw = json.loads(SESSIONS_FILE.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            for sid, item in raw.items():
                if isinstance(item, dict):
                    # Mark any interrupted in-flight job from a previous run as failed
                    if item.get("status") in {"queued", "processing"}:
                        item["status"] = "failed"
                        item["error"] = "Server restarted before processing finished."
                    _sessions[sid] = item
    except Exception:
        pass


def _persist_sessions() -> None:
    try:
        tmp_path = SESSIONS_FILE.with_suffix(".tmp")
        tmp_path.write_text(json.dumps(_sessions, indent=2), encoding="utf-8")
        tmp_path.replace(SESSIONS_FILE)
    except Exception:
        pass


_load_persisted_sessions()


def _update_session(session_id: str, **fields) -> None:
    with _store_lock:
        if session_id in _sessions:
            _sessions[session_id].update(fields)
            _persist_sessions()


def _get_session_copy(session_id: str) -> Optional[dict]:
    with _store_lock:
        session = _sessions.get(session_id)
        return dict(session) if session else None


def _run_video_pipeline(
    session_id: str,
    source_type: str,
    source_value: str,
    language: str,
) -> None:
    session_dir = str(SESSIONS_ROOT / session_id)
    os.makedirs(session_dir, exist_ok=True)
    collection_name = f"vidora_{session_id}"

    try:
        # Stage 1: Downloading media (or preparing uploaded file)
        _update_session(
            session_id,
            status="processing",
            stage=1,
            stage_label=STAGES[1],
            stage_detail=(
                "Downloading audio stream from YouTube via yt-dlp..."
                if source_type == "youtube"
                else "Validating uploaded media file..."
            ),
        )

        if source_type == "youtube":
            wav_path = download_youtube_audio(source_value, output_dir=session_dir)
            if not os.path.exists(wav_path):
                # Fallback if yt-dlp produced a slightly different filename in session_dir
                wav_candidates = list(Path(session_dir).glob("*.wav"))
                if not wav_candidates:
                    raise RuntimeError("YouTube audio download did not produce a WAV file.")
                wav_path = str(wav_candidates[0])
        else:
            wav_path = source_value

        # Stage 2: Extracting audio & chunking
        _update_session(
            session_id,
            stage=2,
            stage_label=STAGES[2],
            stage_detail="Converting audio to 16kHz mono WAV and splitting into chunks...",
        )

        if source_type != "youtube":
            wav_path = convert_to_wav(wav_path)

        audio_seg = AudioSegment.from_wav(wav_path)
        duration_seconds = round(len(audio_seg) / 1000.0, 2)
        chunks = chunk_audio(wav_path)
        _update_session(session_id, duration_seconds=duration_seconds)

        # Stage 3: Transcribing audio with Whisper
        _update_session(
            session_id,
            stage=3,
            stage_label=STAGES[3],
            stage_detail=f"Transcribing {len(chunks)} audio chunk(s) with OpenAI Whisper...",
        )
        transcript = transcribe_all(chunks, language=language)
        if not transcript or not transcript.strip():
            raise RuntimeError("Whisper produced an empty transcript for this media.")

        # Stage 4: Generating title & summary with Groq
        _update_session(
            session_id,
            stage=4,
            stage_label=STAGES[4],
            stage_detail="Generating title and executive summary via Groq...",
        )
        title = generate_title(transcript)
        summary = summarize(transcript)
        _update_session(session_id, title=title)

        # Stage 5: Extracting insights
        _update_session(
            session_id,
            stage=5,
            stage_label=STAGES[5],
            stage_detail="Extracting action items, key decisions, and open questions...",
        )
        action_items = extract_action_items(transcript)
        key_decisions = extract_key_decisions(transcript)
        open_questions = extract_questions(transcript)

        # Stage 6: Creating vector embeddings
        _update_session(
            session_id,
            stage=6,
            stage_label=STAGES[6],
            stage_detail="Generating HuggingFace vector embeddings for transcript chunks...",
        )
        vector_store = build_vector_store(transcript, collection_name=collection_name)

        # Stage 7: Building searchable knowledge base
        _update_session(
            session_id,
            stage=7,
            stage_label=STAGES[7],
            stage_detail="Configuring session-isolated ChromaDB RAG retriever...",
        )
        retriever = get_retriever(vector_store, k=4)
        rag_chain = create_rag_chain(retriever)
        with _store_lock:
            _rag_chains[session_id] = rag_chain

        # Stage 8: Completed
        _update_session(
            session_id,
            status="completed",
            stage=8,
            stage_label=STAGES[8],
            stage_detail="All insights and RAG chat are ready.",
            progress=100,
            finished_at=time.time(),
            results={
                "title": title,
                "transcript": transcript,
                "summary": summary,
                "action_items": action_items,
                "key_decisions": key_decisions,
                "open_questions": open_questions,
            },
        )
    except Exception as exc:
        _update_session(
            session_id,
            status="failed",
            error=str(exc) or "An unexpected error occurred during video processing.",
            finished_at=time.time(),
        )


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
        "groq_configured": bool(os.getenv("GROQ_API_KEY")),
        "storage": {
            "data_dir_writable": os.access(DATA_DIR, os.W_OK),
            "sessions_dir_writable": os.access(SESSIONS_ROOT, os.W_OK),
        },
    }



@app.get("/api/sessions")
def list_sessions(current_user: dict = Depends(require_authenticated_user)):
    with _store_lock:
        items = [
            item.copy() for item in _sessions.values()
            if item.get("owner_id") == current_user["id"]
        ]

    items.sort(key=lambda s: s.get("created_ts", 0), reverse=True)
    summary_list = []
    for item in items:
        summary_list.append(
            {
                "session_id": item["session_id"],
                "status": item["status"],
                "stage": item["stage"],
                "stage_label": item["stage_label"],
                "title": item.get("title") or item.get("source_label"),
                "source_type": item.get("source_type"),
                "source_label": item.get("source_label"),
                "language": item.get("language", "english"),
                "duration_seconds": item.get("duration_seconds"),
                "created_at": item.get("created_at"),
                "error": item.get("error"),
            }
        )
    return {"sessions": summary_list}


@app.post("/api/process")
async def process_video(
    current_user: dict = Depends(require_authenticated_user),
    youtube_url: Optional[str] = Form(default=None),
    language: str = Form(default="english"),
    file: Optional[UploadFile] = File(default=None),
):
    normalized_lang = (language or "english").strip().lower()
    if normalized_lang not in {"english", "hinglish"}:
        raise HTTPException(
            status_code=400,
            detail="Language must be 'english' or 'hinglish'.",
        )

    has_file = file is not None and bool(file.filename)
    cleaned_url = (youtube_url or "").strip()
    has_url = bool(cleaned_url)

    if not has_file and not has_url:
        raise HTTPException(
            status_code=400,
            detail="Provide either a YouTube URL or an audio/video file.",
        )

    session_id = uuid.uuid4().hex[:12]
    session_dir = SESSIONS_ROOT / session_id
    session_dir.mkdir(parents=True, exist_ok=True)

    if has_file:
        ext = Path(file.filename).suffix.lower()
        if ext not in ALLOWED_EXTENSIONS:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported file format '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
            )

        safe_name = Path(file.filename).name
        dest_path = session_dir / safe_name
        total_bytes = 0

        try:
            with dest_path.open("wb") as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    total_bytes += len(chunk)
                    if total_bytes > MAX_UPLOAD_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail="Uploaded file exceeds the 2 GB limit.",
                        )
                    out.write(chunk)
        except HTTPException:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise
        except Exception:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise HTTPException(status_code=500, detail="Failed to save uploaded file.")
        finally:
            await file.close()

        source_type = "file"
        source_value = str(dest_path)
        source_label = safe_name
    else:
        if not (cleaned_url.startswith("http://") or cleaned_url.startswith("https://")):
            shutil.rmtree(session_dir, ignore_errors=True)
            raise HTTPException(
                status_code=400,
                detail="YouTube URL must start with http:// or https://.",
            )
        source_type = "youtube"
        source_value = cleaned_url
        source_label = cleaned_url

    now = time.time()
    session_record = {
        "session_id": session_id,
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
        "language": normalized_lang,
        "duration_seconds": None,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "created_ts": now,
        "started_at": now,
        "finished_at": None,
        "results": None,
    }

    with _store_lock:
        _sessions[session_id] = session_record
        _persist_sessions()

    worker = threading.Thread(
        target=_run_video_pipeline,
        args=(session_id, source_type, source_value, normalized_lang),
        daemon=True,
    )
    worker.start()

    return {"session_id": session_id, "status": "queued"}


@app.get("/api/process/{session_id}/status")
def get_process_status(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    session = _get_owned_session(session_id, current_user)

    end_time = session.get("finished_at") or time.time()
    elapsed = max(0.0, round(end_time - session.get("started_at", end_time), 1))

    return {
        "session_id": session["session_id"],
        "status": session["status"],
        "stage": session["stage"],
        "stage_label": session["stage_label"],
        "stage_detail": session.get("stage_detail"),
        "progress": session.get("progress"),
        "error": session.get("error"),
        "title": session.get("title"),
        "source_type": session.get("source_type"),
        "source_label": session.get("source_label"),
        "elapsed_seconds": elapsed,
    }


@app.get("/api/process/{session_id}/results")
def get_process_results(
    session_id: str,
    current_user: dict = Depends(require_authenticated_user),
):
    session = _get_owned_session(session_id, current_user)

    if session["status"] == "failed":
        raise HTTPException(
            status_code=409,
            detail=session.get("error") or "Video processing failed.",
        )

    if session["status"] != "completed" or not session.get("results"):
        raise HTTPException(
            status_code=409,
            detail="Video processing is still in progress.",
        )

    results = session["results"]
    return {
        "session_id": session["session_id"],
        "title": results["title"],
        "transcript": results["transcript"],
        "summary": results["summary"],
        "action_items": results["action_items"],
        "key_decisions": results["key_decisions"],
        "open_questions": results["open_questions"],
        "source_type": session.get("source_type"),
        "source_label": session.get("source_label"),
        "language": session.get("language", "english"),
        "created_at": session.get("created_at"),
        "duration_seconds": session.get("duration_seconds"),
    }


@app.post("/api/chat/{session_id}")
async def chat_with_video(
    session_id: str,
    payload: ChatRequest,
    current_user: dict = Depends(require_authenticated_user),
):
    question = (payload.question or "").strip()
    if not question:
        raise HTTPException(status_code=400, detail="Question cannot be empty.")

    session = _get_owned_session(session_id, current_user)

    if session["status"] != "completed":
        raise HTTPException(
            status_code=409,
            detail="Video must finish processing before chatting.",
        )

    with _store_lock:
        rag_chain = _rag_chains.get(session_id)

    if rag_chain is None:
        try:
            rag_chain = await asyncio.to_thread(
                load_rag_chain, f"vidora_{session_id}"
            )
            with _store_lock:
                _rag_chains[session_id] = rag_chain
        except Exception:
            raise HTTPException(
                status_code=500,
                detail="Failed to load vector store for this video session.",
            )

    start = time.time()
    try:
        answer = await asyncio.to_thread(ask_question, rag_chain, question)
    except Exception:
        raise HTTPException(
            status_code=502,
            detail="Failed to generate an answer from the AI model.",
        )

    elapsed = round(time.time() - start, 2)
    return {"answer": answer, "elapsed_seconds": elapsed}
