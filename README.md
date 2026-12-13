# ELVAR — AI Video Assistant

ELVAR turns uploaded media or a YouTube transcript into a summary, meeting
insights, searchable transcript passages, and transcript-grounded chat.

## Backend architecture

```text
Vercel React/Vite frontend
        │ same-origin /api proxy
        ▼
Render FastAPI (one active job, no local ML models)
   ├── YouTube transcript ──► Supadata
   ├── uploaded media ──────► FFmpeg disk chunks ──► Groq hosted Whisper
   ├── title/summary/insights/chat ────────────────► Groq
   └── users, sessions, transcripts, chat ────────► Neon PostgreSQL
                                                      └── tsvector + GIN
```

The old stage 6 initialized a multilingual FastEmbed model and downloaded model
files into Render's 512 MB instance. That local model download/inference, along
with local Whisper, could exhaust memory or wait on a model download. Render's
free filesystem is also ephemeral. The backend now does no local speech or
embedding inference. Stage 6 stores text chunks in PostgreSQL and stage 7 uses
PostgreSQL full-text retrieval.

Retrieval is **lexical**, not semantic: words in a question are matched against
transcript words using PostgreSQL `tsvector`, `ts_rank`, and a GIN index. This
avoids model downloads and embedding costs, but paraphrases with no shared terms
may retrieve less well than vector search. Groq receives only the retrieved
passages; if none match, ELVAR returns a transcript-not-found answer without
asking the model to invent context.

Uploaded audio is normalized and extracted by FFmpeg one chunk at a time:
mono, 16 kHz PCM WAV, 8 minutes by default (about 15.4 MB). Each chunk is sent
sequentially to Groq and deleted before the next chunk is created. Groq's
documented transcription endpoint accepts 25 MB files on its free tier and
supports multilingual `whisper-large-v3-turbo`; ELVAR keeps each chunk under
24,000,000 bytes. Groq's account-level audio quotas and free-tier availability
can change, so 429/quota errors are reported rather than silently switching to
a paid provider.

YouTube continues to use Supadata and does not download media or invoke Groq
transcription when a transcript is available. The eight progress stages and
the existing API routes remain in place.

Video titles come from YouTube's public oEmbed metadata for YouTube URLs and
from the uploaded filename for media uploads. Transcript-generated titles are
used only if the YouTube title lookup is unavailable.

## Frontend experience

The React workspace uses shared dark theme tokens, a collapsible desktop
sidebar, and responsive dashboard, processing, analysis, and chat views. The
sign-in page lazy-loads a low-detail Three.js robot that tracks pointer
movement, reacts to form focus and auth outcomes, pauses when offscreen, and
respects reduced-motion preferences. It has a static fallback when WebGL is
unavailable. Assistant answers use `react-markdown` without enabling raw HTML,
and the Markdown parser is loaded only when a response is rendered.

## Persistence

Render's local disk is used only for temporary uploaded media and audio chunks.
With `DATABASE_URL` configured, PostgreSQL stores:

- `users` and `auth_sessions` (existing password/OAuth behavior and cookie
  contract retained)
- `video_sessions` (owner, status, stage, results, transcript, and metadata)
- `transcript_chunks` (searchable chunks, generated `tsvector`, indexed with GIN)
- `chat_messages` (ordered user/assistant turns)

The schema is initialized idempotently at startup. Local development can use
SQLite (`AUTH_DB_PATH`, default `data/auth.db`); Render refuses to start without
`DATABASE_URL`, avoiding a silent fallback to ephemeral production storage.

### Migrate existing local data to Neon

1. Create a Neon PostgreSQL project and copy its connection string. Neon
   currently offers a $0 Free plan; its current published limits include 1 GB
   storage per project and 100 compute-hours per project. Free projects scale
   to zero after inactivity. Check Neon’s current pricing before deployment.
2. Back up the local source files without deleting them:

   ```sh
   cp data/auth.db data/auth.db.pre-neon.bak
   cp data/sessions.json data/sessions.json.pre-neon.bak
   ```

3. Set `DATABASE_URL` in the local, ignored `.env` to the Neon connection
   string. Keep `AUTH_DB_PATH` pointing at the existing `data/auth.db`, and
   keep `ELVAR_DATA_DIR` pointing at the directory containing `sessions.json`.
4. Run:

   ```sh
   python scripts/migrate_local_to_postgres.py
   ```

   The migration copies users, hashed auth-session tokens, video sessions,
   transcripts, and transcript chunks. It is safe to rerun, does not delete or
   rewrite the SQLite/JSON source files, and reports account/session counts
   without printing personal data. Existing in-flight jobs are marked failed
   because their temporary media cannot safely resume. The old Chroma files
   are left untouched; new code no longer reads them. Past chat turns were
   previously held only in browser memory and cannot be migrated.
5. Add the same Neon connection string as the Render `DATABASE_URL` environment
   variable before deploying. Never put it in Git or Vercel.

The migration has no destructive database steps. For rollback, retain the
SQLite/JSON backups and Neon database; do not delete the Neon project or run a
database reset. Redeploying the previous application version leaves PostgreSQL
data intact, but that old version does not read PostgreSQL or the new text
index. Keep the new deployment available if you need to access records created
after migration.

The legacy `data/auth.db`, `data/sessions.json`, and Chroma files were tracked
in Git. This change stages them for removal from the next repository snapshot
and adds ignore rules, but leaves every local file in place for migration.
Removing files from a new commit does not erase their earlier Git history; if
that history is public, treat it as already disclosed and follow the repository
host's history-cleanup guidance before continuing to publish it.

## Environment variables

Copy `.env.example` to `.env` for local development. `.env` is ignored by Git.
Set secrets only in local environment configuration or Render's Environment
page.

Required for hosted processing:

- `DATABASE_URL`: Neon PostgreSQL connection URL (required on Render).
- `GROQ_API_KEY`: Groq key; used for hosted transcription and LLM requests.
- `SUPADATA_API_KEY`: YouTube transcript service key.

Authentication:

- `FRONTEND_URL` (defaults to the deployed Vercel URL)
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`
- `COOKIE_SECURE` (defaults based on `FRONTEND_URL`)

Optional controls (defaults shown):

- `GROQ_MODEL=openai/gpt-oss-20b`
- `GROQ_TRANSCRIPTION_MODEL=whisper-large-v3-turbo`
- `GROQ_TIMEOUT_SECONDS=90`, `GROQ_MAX_RETRIES=3`
- `GROQ_TRANSCRIPTION_TIMEOUT_SECONDS=180`,
  `GROQ_TRANSCRIPTION_RETRIES=3`
- `MAX_UPLOAD_BYTES=104857600` (100 MB)
- `MAX_AUDIO_DURATION_SECONDS=10800` (3 hours)
- `AUDIO_CHUNK_SECONDS=480` (8 minutes; lower if a chunk exceeds the API limit)
- `RAG_CHUNK_SIZE=700`, `RAG_CHUNK_OVERLAP=80`
- `AUTH_DB_PATH=data/auth.db`, `ELVAR_DATA_DIR=data`,
  `ELVAR_SESSIONS_DIR=download/sessions` (local/temporary paths)
- `FFMPEG_PATH` and `FFPROBE_PATH` only if those binaries are not on `PATH`

Groq and Supadata credentials are backend-only. `/api/health` reports whether
they are configured, never their values. `.env.example` contains placeholders
only.

## Deployment

### Render backend

Use the existing Python **Web Service**:

- Build command: `pip install -r requirement.txt`
- Start command:

  ```sh
  exec uvicorn api_server:app --host 0.0.0.0 --port ${PORT:-10000}
  ```

Render's native runtime includes `ffmpeg` and `ffprobe`; no extra FFmpeg
dependency is needed in Python. Deno is not used by this backend. Configure
`DATABASE_URL`, `GROQ_API_KEY`, `SUPADATA_API_KEY`, and the OAuth secrets in
Render before deploying. The health endpoint is `GET /api/health`; it does not
load a model or call external providers. Confirm it reports
`storage.persistent=true` after setting `DATABASE_URL`.

Render free web services sleep after inactivity and lose local filesystem
changes on restart/redeploy. Neon stores the persistent data; uploaded media
and generated audio chunks are temporary and removed when processing exits.

### Vercel frontend

No Vercel change is required. Keep the existing `frontend/vercel.json` API
rewrite to Render and deploy the frontend from the existing frontend project
root. OAuth callback URLs remain:

- `https://elvar-video-assistant.vercel.app/api/auth/google/callback`
- `https://elvar-video-assistant.vercel.app/api/auth/github/callback`

## Tests and operational limits

Run backend tests from the repository root:

```sh
python -m unittest discover -s tests -v
```

Run the frontend production build from `frontend/`:

```sh
npm run build
```

The backend permits one active media job per process, caps uploads at 100 MB
and media duration at 3 hours by default, sets timeouts on provider requests,
retries transient Groq rate/service failures with bounded backoff, and records
failed jobs with an error. Audio extraction and transcription are sequential;
temporary files are removed on success and failure.

No production Render workload or external-provider credentials are available
to this repository's test run. A local passing test does not certify the
512 MB Render limit. The change removes the largest memory risks (Whisper,
PyTorch/Transformers, and local embedding models), but actual peak memory still
depends on FFmpeg, transcript size, Groq SDK dependencies, and Render's runtime.
Verify with a short English upload, a short Hindi/Hinglish upload, a YouTube
video, chat/history after restart, and Render memory metrics before increasing
the job limit or duration cap.

## Security

- Never commit `.env`, provider credentials, or database URLs.
- Keep OAuth secrets and API keys in Render environment variables.
- Validate upload extensions and byte limits before saving; FFmpeg validates
  actual media content.
- Every session, result, chat, and history endpoint checks session ownership.
- Do not commit credentials to the frontend or expose them through health
  responses.
