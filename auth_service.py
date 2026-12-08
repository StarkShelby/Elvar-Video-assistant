"""
ELVAR authentication service.

Required environment variables:
  FRONTEND_URL=https://elvar-video-assistant.vercel.app
  GOOGLE_CLIENT_ID=...
  GOOGLE_CLIENT_SECRET=...
  GITHUB_CLIENT_ID=...
  GITHUB_CLIENT_SECRET=...

Optional:
  AUTH_DB_PATH=/var/data/auth.db   # Use a persistent Render disk mount in production.

OAuth callback URLs registered with Google/GitHub must be:
  https://elvar-video-assistant.vercel.app/api/auth/google/callback
  https://elvar-video-assistant.vercel.app/api/auth/github/callback

These callback URLs assume Vercel proxies /api/* to the Render backend.
"""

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
from fastapi import APIRouter, Cookie, HTTPException, Response
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

load_dotenv()

SESSION_COOKIE_NAME = "elvar_session"
OAUTH_STATE_COOKIE = "elvar_oauth_state"
SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
OAUTH_STATE_TTL_SECONDS = 10 * 60

FRONTEND_URL = (
    os.getenv("FRONTEND_URL", "https://elvar-video-assistant.vercel.app")
    .strip()
    .rstrip("/")
)

# On Render, set AUTH_DB_PATH to a file on a persistent disk, for example
# /var/data/auth.db, and mount the disk at /var/data.
AUTH_DB_PATH = Path(os.getenv("AUTH_DB_PATH", "data/auth.db"))
AUTH_DB_PATH.parent.mkdir(parents=True, exist_ok=True)

COOKIE_SECURE = (
    os.getenv("COOKIE_SECURE", str(FRONTEND_URL.startswith("https://"))).strip().lower()
    in {"1", "true", "yes", "on"}
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _get_google_creds():
    client_id = (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
    client_secret = (
        os.getenv("GOOGLE_CLIENT_SECRET")
        or os.getenv("GOOGLE_CLIENT_SESCRET")  # backwards compatibility for old typo
        or ""
    ).strip()
    return client_id, client_secret


def _get_github_creds():
    return (
        (os.getenv("GITHUB_CLIENT_ID") or "").strip(),
        (os.getenv("GITHUB_CLIENT_SECRET") or "").strip(),
    )


def _oauth_callback_url(provider: str) -> str:
    # Vercel's /api/* rewrite must forward this path to Render.
    return f"{FRONTEND_URL}/api/auth/{provider}/callback"


def _db_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(str(AUTH_DB_PATH), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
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
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions(user_id)"
        )


init_auth_db()


def _hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    derived = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, 310_000
    )
    return f"{salt.hex()}:{derived.hex()}"


def _verify_password(password: str, stored_hash: Optional[str]) -> bool:
    if not stored_hash or ":" not in stored_hash:
        return False
    try:
        salt_hex, expected_hex = stored_hash.split(":", 1)
        derived = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt_hex),
            310_000,
        )
        return hmac.compare_digest(derived.hex(), expected_hex)
    except (ValueError, TypeError):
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


def _set_session_cookie(response: Response, raw_token: str) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=SESSION_TTL_SECONDS,
        path="/",
    )


def _create_session(user_id: int, response: Response) -> None:
    raw_token = secrets.token_urlsafe(32)
    expires_at = time.time() + SESSION_TTL_SECONDS
    with _db_conn() as conn:
        conn.execute(
            """
            INSERT INTO auth_sessions (token_hash, user_id, expires_at)
            VALUES (?, ?, ?)
            """,
            (_hash_token(raw_token), user_id, expires_at),
        )
    _set_session_cookie(response, raw_token)


def _get_user_from_token(raw_token: Optional[str]) -> Optional[dict]:
    if not raw_token:
        return None
    now = time.time()
    with _db_conn() as conn:
        row = conn.execute(
            """
            SELECT u.*
            FROM auth_sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token_hash = ? AND s.expires_at > ?
            """,
            (_hash_token(raw_token), now),
        ).fetchone()
    return _serialize_user(row) if row else None


def _upsert_oauth_user(
    email: str,
    name: str,
    avatar_url: Optional[str],
    provider: str,
    provider_id: str,
) -> dict:
    normalized_email = email.strip().lower()
    if not normalized_email:
        raise ValueError("OAuth provider did not return an email.")

    created_at = datetime.now(timezone.utc).isoformat()
    with _db_conn() as conn:
        existing = conn.execute(
            "SELECT * FROM users WHERE email = ?", (normalized_email,)
        ).fetchone()

        if existing:
            conn.execute(
                """
                UPDATE users
                SET name = ?, avatar_url = COALESCE(?, avatar_url),
                    provider = ?, provider_id = ?
                WHERE id = ?
                """,
                (name, avatar_url, provider, provider_id, existing["id"]),
            )
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?", (existing["id"],)
            ).fetchone()
        else:
            cursor = conn.execute(
                """
                INSERT INTO users
                    (email, name, avatar_url, password_hash, provider, provider_id, created_at)
                VALUES (?, ?, ?, NULL, ?, ?, ?)
                """,
                (
                    normalized_email,
                    name,
                    avatar_url,
                    provider,
                    provider_id,
                    created_at,
                ),
            )
            row = conn.execute(
                "SELECT * FROM users WHERE id = ?", (cursor.lastrowid,)
            ).fetchone()

    return _serialize_user(row)


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=8, max_length=256)


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=1, max_length=256)


@router.get("/providers")
def get_oauth_providers():
    google_id, google_secret = _get_google_creds()
    github_id, github_secret = _get_github_creds()
    return {
        "google": bool(google_id and google_secret),
        "github": bool(github_id and github_secret),
    }


@router.get("/me")
def get_current_user(
    elvar_session: Optional[str] = Cookie(
        default=None, alias=SESSION_COOKIE_NAME
    ),
):
    user = _get_user_from_token(elvar_session)
    if not user:
        raise HTTPException(status_code=401, detail="Not authenticated.")
    return {"user": user}


@router.post("/register")
def register_user(payload: RegisterRequest, response: Response):
    name = payload.name.strip()
    email = payload.email.strip().lower()
    password = payload.password

    if not name:
        raise HTTPException(status_code=400, detail="Full name is required.")
    if "@" not in email:
        raise HTTPException(status_code=400, detail="Please enter a valid email address.")

    password_hash = _hash_password(password)
    created_at = datetime.now(timezone.utc).isoformat()

    try:
        with _db_conn() as conn:
            cursor = conn.execute(
                """
                INSERT INTO users
                    (email, name, avatar_url, password_hash, provider, provider_id, created_at)
                VALUES (?, ?, NULL, ?, 'local', NULL, ?)
                """,
                (email, name, password_hash, created_at),
            )
            user_id = cursor.lastrowid
    except sqlite3.IntegrityError:
        raise HTTPException(
            status_code=409,
            detail="An account with this email already exists.",
        )

    _create_session(user_id, response)
    with _db_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return {"user": _serialize_user(row)}


@router.post("/login")
def login_user(payload: LoginRequest, response: Response):
    email = payload.email.strip().lower()
    with _db_conn() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE email = ?", (email,)
        ).fetchone()

    if not row or not _verify_password(payload.password, row["password_hash"]):
        raise HTTPException(status_code=401, detail="Invalid email or password.")

    _create_session(row["id"], response)
    return {"user": _serialize_user(row)}


@router.post("/logout")
def logout_user(
    response: Response,
    elvar_session: Optional[str] = Cookie(
        default=None, alias=SESSION_COOKIE_NAME
    ),
):
    if elvar_session:
        with _db_conn() as conn:
            conn.execute(
                "DELETE FROM auth_sessions WHERE token_hash = ?",
                (_hash_token(elvar_session),),
            )

    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        secure=COOKIE_SECURE,
        httponly=True,
        samesite="lax",
    )
    return {"status": "ok"}


def _set_oauth_state_cookie(response: Response, state: str) -> None:
    response.set_cookie(
        key=OAUTH_STATE_COOKIE,
        value=state,
        httponly=True,
        secure=COOKIE_SECURE,
        samesite="lax",
        max_age=OAUTH_STATE_TTL_SECONDS,
        path="/",
    )


def _valid_oauth_state(query_state: Optional[str], cookie_state: Optional[str]) -> bool:
    return bool(
        query_state
        and cookie_state
        and hmac.compare_digest(query_state, cookie_state)
    )


def _signin_error(message: str) -> RedirectResponse:
    return RedirectResponse(
        url=f"{FRONTEND_URL}/signin?error={quote(message)}",
        status_code=302,
    )


@router.get("/google/login")
def google_login():
    client_id, client_secret = _get_google_creds()
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail="Google OAuth is not configured on the server.",
        )

    state = secrets.token_urlsafe(32)
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": _oauth_callback_url("google"),
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "access_type": "offline",
            "prompt": "select_account",
        }
    )
    response = RedirectResponse(
        url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}"
    )
    _set_oauth_state_cookie(response, state)
    return response


@router.get("/google/callback")
async def google_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    elvar_oauth_state: Optional[str] = Cookie(
        default=None, alias=OAUTH_STATE_COOKIE
    ),
):
    if error:
        return _signin_error(error)
    if not code or not _valid_oauth_state(state, elvar_oauth_state):
        return _signin_error("Invalid OAuth state")

    client_id, client_secret = _get_google_creds()
    if not client_id or not client_secret:
        return _signin_error("Google OAuth is not configured")

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            token_response = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": _oauth_callback_url("google"),
                    "grant_type": "authorization_code",
                },
            )
            token_response.raise_for_status()
            token_data = token_response.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return _signin_error("Google did not return an access token")

            profile_response = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            profile_response.raise_for_status()
            profile = profile_response.json()

        email = profile.get("email")
        if not email or not profile.get("verified_email", False):
            return _signin_error("Google email is missing or not verified")

        user = _upsert_oauth_user(
            email=email,
            name=profile.get("name") or email.split("@")[0],
            avatar_url=profile.get("picture"),
            provider="google",
            provider_id=str(profile.get("id") or ""),
        )
    except (httpx.HTTPError, ValueError, KeyError):
        return _signin_error("Google authentication failed")

    response = RedirectResponse(url=f"{FRONTEND_URL}/", status_code=302)
    response.delete_cookie(
        key=OAUTH_STATE_COOKIE,
        path="/",
        secure=COOKIE_SECURE,
        httponly=True,
        samesite="lax",
    )
    _create_session(user["id"], response)
    return response


@router.get("/github/login")
def github_login():
    client_id, client_secret = _get_github_creds()
    if not client_id or not client_secret:
        raise HTTPException(
            status_code=503,
            detail="GitHub OAuth is not configured on the server.",
        )

    state = secrets.token_urlsafe(32)
    params = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": _oauth_callback_url("github"),
            "scope": "read:user user:email",
            "state": state,
        }
    )
    response = RedirectResponse(
        url=f"https://github.com/login/oauth/authorize?{params}"
    )
    _set_oauth_state_cookie(response, state)
    return response


@router.get("/github/callback")
async def github_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
    elvar_oauth_state: Optional[str] = Cookie(
        default=None, alias=OAUTH_STATE_COOKIE
    ),
):
    if error:
        return _signin_error(error)
    if not code or not _valid_oauth_state(state, elvar_oauth_state):
        return _signin_error("Invalid OAuth state")

    client_id, client_secret = _get_github_creds()
    if not client_id or not client_secret:
        return _signin_error("GitHub OAuth is not configured")

    try:
        async with httpx.AsyncClient(timeout=20.0) as client:
            token_response = await client.post(
                "https://github.com/login/oauth/access_token",
                headers={"Accept": "application/json"},
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code,
                    "redirect_uri": _oauth_callback_url("github"),
                },
            )
            token_response.raise_for_status()
            token_data = token_response.json()
            access_token = token_data.get("access_token")
            if not access_token:
                return _signin_error("GitHub did not return an access token")

            headers = {
                "Authorization": f"Bearer {access_token}",
                "Accept": "application/vnd.github+json",
            }
            profile_response = await client.get(
                "https://api.github.com/user", headers=headers
            )
            profile_response.raise_for_status()
            profile = profile_response.json()

            email = profile.get("email")
            if not email:
                emails_response = await client.get(
                    "https://api.github.com/user/emails", headers=headers
                )
                emails_response.raise_for_status()
                emails = emails_response.json()
                verified = [item for item in emails if item.get("verified")]
                primary = next(
                    (item for item in verified if item.get("primary")), None
                )
                chosen = primary or (verified[0] if verified else None)
                email = chosen.get("email") if chosen else None

        if not email:
            return _signin_error(
                "GitHub did not return a verified email. Verify an email in GitHub and try again."
            )

        user = _upsert_oauth_user(
            email=email,
            name=profile.get("name") or profile.get("login") or email.split("@")[0],
            avatar_url=profile.get("avatar_url"),
            provider="github",
            provider_id=str(profile.get("id") or ""),
        )
    except (httpx.HTTPError, ValueError, KeyError):
        return _signin_error("GitHub authentication failed")

    response = RedirectResponse(url=f"{FRONTEND_URL}/", status_code=302)
    response.delete_cookie(
        key=OAUTH_STATE_COOKIE,
        path="/",
        secure=COOKIE_SECURE,
        httponly=True,
        samesite="lax",
    )
    _create_session(user["id"], response)
    return response
