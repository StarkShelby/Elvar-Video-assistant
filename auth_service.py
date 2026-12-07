import hashlib
import hmac
import os
import secrets
import sqlite3
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional
from urllib.parse import quote, urlencode

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

load_dotenv()

DATA_DIR = Path("data")
DATA_DIR.mkdir(parents=True, exist_ok=True)
AUTH_DB_PATH = DATA_DIR / "auth.db"

SESSION_COOKIE_NAME = "vidora_session"
OAUTH_STATE_COOKIE = "vidora_oauth_state"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60  # 7 days

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _get_google_creds():
    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    client_secret = (
        os.getenv("GOOGLE_CLIENT_SECRET") or os.getenv("GOOGLE_CLIENT_SESCRET") or ""
    ).strip()
    return client_id, client_secret


def _get_github_creds():
    client_id = (os.getenv("GITHUB_CLIENT_ID") or "").strip()
    client_secret = (os.getenv("GITHUB_CLIENT_SECRET") or "").strip()
    return client_id, client_secret


def _frontend_base_url(request: Request) -> str:
    configured = (os.getenv("FRONTEND_URL") or "").strip().rstrip("/")
    if configured:
        return configured
    # When proxied through Vite (localhost:5173 or 127.0.0.1:5173), X-Forwarded-Host or Referer/Host reflects frontend origin
    forwarded_host = request.headers.get("x-forwarded-host")
    forwarded_proto = request.headers.get("x-forwarded-proto", "http")
    if forwarded_host:
        return f"{forwarded_proto}://{forwarded_host}"
    host = request.headers.get("host", "localhost:5173")
    if ":8000" in host:
        return "http://localhost:5173"
    return f"{request.url.scheme}://{host}"


def _oauth_callback_url(request: Request, provider: str) -> str:
    base = _frontend_base_url(request)
    return f"{base}/api/auth/{provider}/callback"


def _db_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(AUTH_DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_auth_db() -> None:
    with _db_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                email TEXT NOT NULL UNIQUE,
                name TEXT NOT NULL,
                avatar_url TEXT,
                password_hash TEXT,
                provider TEXT NOT NULL DEFAULT 'local',
                provider_id TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS auth_sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                expires_at REAL NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
            )
            """
        )
        conn.commit()


init_auth_db()


def _hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), bytes.fromhex(salt), 200_000)
    return f"{salt}:{dk.hex()}"


def _verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash or ":" not in stored_hash:
        return False
    salt_hex, hash_hex = stored_hash.split(":", 1)
    try:
        dk = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), 200_000
        )
        return hmac.compare_digest(dk.hex(), hash_hex)
    except Exception:
        return False


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _serialize_user(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "email": row["email"],
        "name": row["name"],
        "avatar_url": row["avatar_url"],
        "provider": row["provider"],
    }


def _create_session(user_id: int, response: Response) -> None:
    raw_token = secrets.token_urlsafe(32)
    token_hash = _hash_token(raw_token)
    expires_at = time.time() + SESSION_TTL_SECONDS

    with _db_conn() as conn:
        conn.execute(
            "INSERT INTO auth_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
            (token_hash, user_id, expires_at),
        )
        conn.commit()

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        max_age=SESSION_TTL_SECONDS,
        path="/",
    )


def _get_user_from_token(raw_token: Optional[str]) -> Optional[dict]:
    if not raw_token:
        return None
    token_hash = _hash_token(raw_token)
    now = time.time()
    with _db_conn() as conn:
        row = conn.execute(
            """
            SELECT u.* FROM auth_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?
            """,
            (token_hash, now),
        ).fetchone()
    return _serialize_user(row) if row else None


def _upsert_oauth_user(
    email: str, name: str, avatar_url: Optional[str], provider: str, provider_id: str
) -> dict:
    normalized_email = email.strip().lower()
    now_iso = datetime.now(timezone.utc).isoformat()
    with _db_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM users WHERE email = ?", (normalized_email,)
        ).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE users
                SET name = ?, avatar_url = COALESCE(?, avatar_url), provider = ?, provider_id = ?
                WHERE id = ?
                """,
                (name, avatar_url, provider, provider_id, existing["id"]),
            )
            conn.commit()
            updated = conn.execute(
                "SELECT * FROM users WHERE id = ?", (existing["id"],)
            ).fetchone()
            return _serialize_user(updated)

        cursor = conn.execute(
            """
            INSERT INTO users (email, name, avatar_url, password_hash, provider, provider_id, created_at)
            VALUES (?, ?, ?, NULL, ?, ?, ?)
            """,
            (normalized_email, name, avatar_url, provider, provider_id, now_iso),
        )
        conn.commit()
        created = conn.execute(
            "SELECT * FROM users WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()
        return _serialize_user(created)


class RegisterRequest(BaseModel):
    name: str
    email: str
    password: str


class LoginRequest(BaseModel):
    email: str
    password: str


@router.get("/providers")
def get_oauth_providers():
    g_id, g_secret = _get_google_creds()
    gh_id, gh_secret = _get_github_creds()
    return {
        "google": bool(g_id and g_secret),
        "github": bool(gh_id and gh_secret),
    }


@router.get("/me")
def get_current_user(vidora_session: Optional[str] = Cookie(default=None)):
    user = _get_user_from_token(vidora_session)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated.")
    return {"user": user}


@router.post("/register")
def register_user(payload: RegisterRequest, response: Response):
    name = (payload.name or "").strip()
    email = (payload.email or "").strip().lower()
    password = payload.password or ""

    if not name:
        raise HTTPException(status_code=400, detail="Full name is required.")
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")
    if len(password) < 8:
        raise HTTPException(status_code=400, detail="Password must be at least 8 characters.")

    pw_hash = _hash_password(password)
    now_iso = datetime.now(timezone.utc).isoformat()

    with _db_conn() as conn:
        existing = conn.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
        if existing:
            raise HTTPException(
                status_code=409, detail="An account with this email already exists."
            )
        cursor = conn.execute(
            """
            INSERT INTO users (email, name, avatar_url, password_hash, provider, provider_id, created_at)
            VALUES (?, ?, NULL, ?, 'local', NULL, ?)
            """,
            (email, name, pw_hash, now_iso),
        )
        conn.commit()
        user_row = conn.execute(
            "SELECT * FROM users WHERE id = ?", (cursor.lastrowid,)
        ).fetchone()

    _create_session(user_row["id"], response)
    return {"user": _serialize_user(user_row)}


@router.post("/login")
def login_user(payload: LoginRequest, response: Response):
    email = (payload.email or "").strip().lower()
    password = payload.password or ""

    if not email or not password:
        raise HTTPException(status_code=400, detail="Email and password are required.")

    with _db_conn() as conn:
        user_row = conn.execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()

    if not user_row:
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    if not user_row["password_hash"]:
        raise HTTPException(
            status_code=400,
            detail=f"This account uses {user_row['provider'].title()} sign-in. Please continue with {user_row['provider'].title()}.",
        )

    if not _verify_password(password, user_row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    _create_session(user_row["id"], response)
    return {"user": _serialize_user(user_row)}


@router.post("/logout")
def logout_user(
    response: Response, vidora_session: Optional[str] = Cookie(default=None)
):
    if vidora_session:
        token_hash = _hash_token(vidora_session)
        with _db_conn() as conn:
            conn.execute("DELETE FROM auth_sessions WHERE token_hash = ?", (token_hash,))
            conn.commit()
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"status": "ok"}


@router.get("/google/login")
def google_login(request: Request):
    client_id, client_secret = _get_google_creds()
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail="Google OAuth is not configured on the server.",
        )

    state = secrets.token_urlsafe(24)
    redirect_uri = _oauth_callback_url(request, "google")
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "offline",
            "prompt": "select_account",
        }
    )
    resp = RedirectResponse(url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}")
    resp.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        samesite="lax",
        max_age=600,
        path="/",
    )
    return resp


@router.get("/google/callback")
async def google_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    vidora_oauth_state: Optional[str] = Cookie(default=None),
):
    frontend = _frontend_base_url(request)
    if error:
        return RedirectResponse(url=f"{frontend}/signin?error={quote(error)}")

    if not code or not state or not vidora_oauth_state or not hmac.compare_digest(state, vidora_oauth_state):
        return RedirectResponse(url=f"{frontend}/signin?error=Invalid+OAuth+state")

    client_id, client_secret = _get_google_creds()
    redirect_uri = _oauth_callback_url(request, "google")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_res = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            token_data = token_res.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return RedirectResponse(
                    url=f"{frontend}/signin?error=Failed+to+obtain+Google+access+token"
                )

            profile_res = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            profile = profile_res.json()
    except Exception:
        return RedirectResponse(url=f"{frontend}/signin?error=Google+authentication+failed")

    email = profile.get("email")
    if not email:
        return RedirectResponse(url=f"{frontend}/signin?error=Google+did+not+return+an+email")

    name = profile.get("name") or email.split("@")[0]
    avatar_url = profile.get("picture")
    provider_id = str(profile.get("id") or "")

    user = _upsert_oauth_user(
        email=email,
        name=name,
        avatar_url=avatar_url,
        provider="google",
        provider_id=provider_id,
    )

    resp = RedirectResponse(url=f"{frontend}/")
    resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    _create_session(user["id"], resp)
    return resp


@router.get("/github/login")
def github_login(request: Request):
    client_id, client_secret = _get_github_creds()
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail="GitHub OAuth is not configured on the server.",
        )

    state = secrets.token_urlsafe(24)
    redirect_uri = _oauth_callback_url(request, "github")
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "scope": "read:user user:email",
            "state": state,
        }
    )
    resp = RedirectResponse(url=f"https://github.com/login/oauth/authorize?{params}")
    resp.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        samesite="lax",
        max_age=600,
        path="/",
    )
    return resp


@router.get("/github/callback")
async def github_callback(
    request: Request,
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    vidora_oauth_state: Optional[str] = Cookie(default=None),
):
    frontend = _frontend_base_url(request)
    if error:
        return RedirectResponse(url=f"{frontend}/signin?error={quote(error)}")

    if not code or not state or not vidora_oauth_state or not hmac.compare_digest(state, vidora_oauth_state):
        return RedirectResponse(url=f"{frontend}/signin?error=Invalid+OAuth+state")

    client_id, client_secret = _get_github_creds()
    redirect_uri = _oauth_callback_url(request, "github")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_res = await client.post(
                "https://github.com/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code,
                    "redirect_uri": redirect_uri,
                },
            )
            token_data = token_res.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return RedirectResponse(
                    url=f"{frontend}/signin?error=Failed+to+obtain+GitHub+access+token"
                )

            gh_headers = {
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/vnd.github+json",
            }
            profile_res = await client.get("https://api.github.com/user", headers=gh_headers)
            profile = profile_res.json()

            email = profile.get("email")
            if not email:
                emails_res = await client.get(
                    "https://api.github.com/user/emails", headers=gh_headers
                )
                if emails_res.status_code == 200:
                    emails = emails_res.json()
                    primary = next(
                        (e for e in emails if e.get("primary") and e.get("verified")),
                        None,
                    )
                    fallback = next((e for e in emails if e.get("verified")), None)
                    chosen = primary or fallback or (emails[0] if emails else None)
                    email = chosen.get("email") if chosen else None
    except Exception:
        return RedirectResponse(url=f"{frontend}/signin?error=GitHub+authentication+failed")

    if not email:
        return RedirectResponse(url=f"{frontend}/signin?error=GitHub+did+not+return+an+email")

    name = profile.get("name") or profile.get("login") or email.split("@")[0]
    avatar_url = profile.get("avatar_url")
    provider_id = str(profile.get("id") or "")

    user = _upsert_oauth_user(
        email=email,
        name=name,
        avatar_url=avatar_url,
        provider="github",
        provider_id=provider_id,
    )

    resp = RedirectResponse(url=f"{frontend}/")
    resp.delete_cookie(key=OAUTH_STATE_COOKIE, path="/")
    _create_session(user["id"], resp)
    return resp
