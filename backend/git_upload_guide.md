# 📂 Backend Git Upload Guide (HKDNAI)

## 🎯 Purpose
*Document which backend files should be tracked, the logical *context* each file belongs to, and a step‑by‑step Git workflow. If a context description becomes long, it is split into separate functional sections.*

---

## 1️⃣  Repository layout (backend folder)
```
backend/
├─ app/
│   ├─ __init__.py
│   ├─ main.py                     # FastAPI app entry point
│   ├─ core/                       # core utilities & config
│   │   ├─ __init__.py
│   │   ├─ config.py                # environment variables, CORS config, JWT secret
│   │   ├─ db.py                    # DB connection helper
│   │   └─ ...
│   ├─ api/                        # API routers (grouped by domain)
│   │   ├─ __init__.py
│   │   ├─ auth.py                  # login / logout endpoints
│   │   ├─ admin.py                 # admin‑only routes
│   │   ├─ management.py            # project/meeting management
│   │   ├─ media.py                 # media upload / validation
│   │   ├─ documents.py
│   │   ├─ transcripts.py
│   │   ├─ jobs.py
│   │   ├─ listening.py
│   │   └─ ...
│   ├─ companies.py                # company‑related models & services
│   ├─ projects.py                  # project CRUD
│   ├─ worker.py                    # background worker entry point
│   ├─ payment_vnpay.py             # VNPAY integration
│   └─ ...
├─ Dockerfile
├─ requirements.txt
└─ ...
```

---

## 2️⃣  What to **stage** (Git add) – file groups
| 📁 Group | 📄 Files (examples) | 📖 Context description |
|---------|--------------------|-----------------------|
| **Core** | `app/core/config.py`, `app/core/db.py` | Holds global configuration (CORS origins, JWT secret, DB URL) and DB connection wrapper. |
| **App bootstrap** | `app/main.py` | Creates the FastAPI instance, adds middleware, registers all routers. |
| **Auth API** | `app/api/auth.py` | Login, token refresh, logout, password reset logic. |
| **Admin API** | `app/api/admin.py` | Admin‑only endpoints, user management, system settings. |
| **Business logic routers** | `app/api/management.py`, `app/api/media.py`, `app/api/documents.py`, `app/api/transcripts.py`, `app/api/jobs.py`, `app/api/listening.py` | Each file groups routes that operate on a specific domain (meeting management, media handling, document storage, transcript processing, background job control, audio listening). |
| **Domain models / services** | `companies.py`, `projects.py`, `worker.py`, `payment_vnpay.py` | Pure‑Python modules that implement data‑access objects, service classes, and external‑service integrations. |
| **Infrastructure** | `Dockerfile`, `requirements.txt`, `setup_assistant_light.py` (scripts folder) | Needed for container builds and dependency installation. |

> **Tip:** When you modify any file inside a group, stage **the whole group** (e.g., `git add app/api/media.py app/api/media/*.py`) to keep commits atomic.

---

## 3️⃣  Context description (split by functional area)
### 3.1 Core & Configuration
*File:* `app/core/config.py`
```python
class Settings(BaseSettings):
    JWT_SECRET: str = os.getenv("JWT_SECRET")
    ALLOWED_ORIGINS: List[str] = ["http://localhost:5173"]
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379")
    # … other env vars
```
**What it does:**
- Centralises all env‑var access.
- Provides the CORS whitelist used by the middleware in `main.py`.
- Stores secret keys (JWT, encryption) – must be ≥ 32 chars.
- Used by many modules (`api/*`, `core/db.py`).

---
### 3.2 FastAPI bootstrap (`app/main.py`)
*Key responsibilities:*
1. Initialise `FastAPI` with title, version, and the **lifespan** context manager (creates storage folder, validates secret length).
2. Add `CORSMiddleware` based on `config.ALLOWED_ORIGINS`.
3. Register every router via a loop (`for router in (auth_router, projects_router, …): app.include_router(router, prefix='/api')`).
4. Expose health‑check endpoints (`/api/health`, `/api/health/database`).

---
### 3.3 Auth router (`app/api/auth.py`)
*Endpoints:* `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`.
*Important logic:*
- Validates credentials against the DB.
- Issues a JWT with `exp` claim.
- Performs **origin validation** (`if request.headers['origin'] not in config.ALLOWED_ORIGINS: raise HTTPException(400, "Nguồn yêu cầu không hợp lệ")`).
- Rate‑limits login attempts using Redis if available; falls back to an in‑process limiter.

---
### 3.4 Management router (`app/api/management.py`)
*Handles:* project creation, meeting scheduling, participant invitation, status updates.
*Key classes:* `ProjectService`, `MeetingService` – both use `core.db.connection()` for transactional queries.

---
### 3.5 Media router (`app/api/media.py`)
*Tasks:* upload files, validate MIME types, store under `config.STORAGE_ROOT`, generate file‑metadata entries.
*Uses:* `Pillow` for image checks, `ffmpeg`‑style utilities (outside repo) for audio/video validation.

---
### 3.6 Background worker (`worker.py`)
*Entry point for Celery:* defines `celery_app = Celery('worker', broker=config.REDIS_URL)`.
*Note:* Celery is optional – you can comment out the import line in `requirements.txt` if you don’t run workers locally.

---
### 3.7 Payment integration (`payment_vnpay.py`)
*Implements* VNPAY request signing, callback verification, and order status polling.
*Sensitive data* (merchant secret) is read from `config.VNPAY_SECRET`.

---
## 4️⃣  Git workflow for backend changes
```bash
# 1. Verify you are on the correct branch
git checkout main   # or your feature branch

# 2. Pull latest remote changes (rebase to keep a linear history)
git pull --rebase origin main   # replace "main" with your branch name

# 3. Stage the changed files (example: you edited auth and config)
#   - You can stage by group or individually.
#   - The following command adds everything under app/ that changed.

git add app/          # stage all backend changes
#   Or stage a specific group:
#   git add app/api/auth.py app/core/config.py

# 4. Commit with a conventional‑commit style message
#   <type>(<scope>): <subject>
#   Types: feat, fix, refactor, docs, test, chore

git commit -m "feat(auth): add rate‑limit headers and improve error message"

# 5. Push – if you rebased, you may need force‑push (use with care)
#   Normal push when no rebase conflicts:

git push origin HEAD
#   If you rebased and the remote already has your previous commits:
#   git push --force-with-lease origin HEAD
```

---
## 5️⃣  Large context handling (splitting)
If a *function* or *module* needs a long explanatory comment (e.g., API spec), keep the narrative **inside the file** but split it into **doc‑string sections**:
```python
"""auth.py – Authentication routes

### Overview
- login: validates user/password, returns JWT
- refresh: rotates token, checks blacklist
- logout: revokes token

### Security notes
- Rate‑limit: 30 attempts per minute per IP
- Origin check – see `config.ALLOWED_ORIGINS`
"""
```
For documentation that is too big for a single file, create a dedicated `docs/` directory inside `backend/`:
```
backend/
├─ docs/
│   ├─ auth_spec.md      # full OpenAPI‑style spec for auth
│   ├─ media_handling.md # storage layout, MIME validation rules
│   └─ worker.md         # Celery tasks description
```
Add the `docs/` folder to the repo (it’s plain markdown, no code impact). Reference it from the module doc‑string with a link, e.g. `See docs/auth_spec.md for the full request/response schema`.

---
## 6️⃣  Quick checklist before pushing backend changes
1. `git status` → no un‑staged changes.   
2. Run lint / type‑check (optional): `ruff check app/ && mypy app/`.   
3. Run unit tests (if any): `pytest backend/tests`.   
4. Verify **CORS** origins list includes your UI URL (important for login).   
5. Ensure **JWT_SECRET** ≥ 32 chars in `.env`.   
6. Run `git log -1` to confirm the commit message is clear.   
7. Push and verify on GitHub/GitLab UI.   

---
## 7️⃣  File created for you
- **Path:** `backend/git_upload_guide.md` (the content you are reading).
- Add it to the repo with:
```bash
git add backend/git_upload_guide.md
git commit -m "docs: add backend upload guide and context split by function"
git push
```

---

*This guide is generated by Antigravity to make your backend Git workflow reliable and well‑documented.*