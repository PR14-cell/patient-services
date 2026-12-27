# Patient Services Operations Hub

Patient Services Operations Hub is a self-hosted healthcare operations and daily production tracking application with configurable organization branding, encrypted PHI storage, audit logging, and backup/restore tooling.

- **Repository:** https://github.com/PR14-cell/patient-services.git
- **Version:** 1.0.0

---

## Core Features

1. **Patient Directory & Record IDs:** Auto-generated non-PHI internal identifiers (`PT-1001`, ...) that are clickable across Patients, Follow-ups, Dashboard Activity, and Audit Logs to open the patient chart directly. Includes live search by record ID, name, phone number, or account number (with encrypted blind-index matching), full 6-field patient editing, duplicate detection during intake, and bulk **CSV Import** (with sample template, UTF-8 BOM handling, preview, and row-level validation).
2. **Interaction Logging & Personal Presets:** Step-by-step lookup → patient intake → log interaction flow with phone formatting, inline **Previous Logs**, call outcomes (including `Others`), per-user customizable **Call Sources**, and global + personal **Note Templates** (users can create, edit, hide, override, or restore their own defaults).
3. **Automated Attempt Sequencing & Daily Production:** Backend-enforced outbound attempt numbers under transactional row locking. Enforces at most one patient-level production credit per organization work date (`organization_id + patient_id + work_date`) while keeping every interaction in immutable history. Supports custom `From`–`To` date ranges, quick presets (`Today`, `Yesterday`, `This Week`, `This Month`, `30 Days`), scaled multi-day targets, outcome breakdowns, and supervisor credit reassignment.
4. **Follow-up Queues & Appointments:** Overdue, Due Today, and Upcoming queues with live sidebar badge counts, a **Team Queue** view with reassign and cancel actions for managers/admins, and patient appointment history inside the patient chart modal.
5. **Role-Scoped Exports & Standardized Dates:** Server-side `.xlsx` and `.csv` exports (10,000-row cap) for Interaction History and Daily Production with attempt-number, practice, and team filters plus spreadsheet formula-injection protection. Employees export only their own rows with contact PII masked; managers/admins with `reports:export` export full records. Display and exported dates are standardized to **`MM/DD/YYYY`** (timestamps: `MM/DD/YYYY HH:mm`).
6. **Authentication, Recovery & Session Security:**
   - First-run setup wizard (`/setup`) locked permanently after the initial admin account is created.
   - Argon2id password hashing, `HttpOnly` session cookies, Double Submit Cookie CSRF enforcement, login/OTP/unlock rate limiting, 60-minute inactivity workstation lock (persisted server-side), and backend-enforced `must_change_password` redirects.
   - Self-service **backup recovery codes** (8 single-use `XXXX-XXXX` codes) and **Admin password reset** (temporary password or 1-hour one-time reset link) plus live `Last Login` tracking and **Revoke Sessions** in `Admin > Users`.
7. **Optional Gmail / SMTP Integration (`Admin > Email`):** Encrypted App Password storage for email login OTP (sent and required **only** for verified email addresses, with an in-app verification notice banner for unverified users), email verification links (`/verify-email`), forgot-password reset links (`/reset-password`), and security notifications.
8. **Encrypted Backup, Restore & Config Export (`Admin > Database Backup`):** Download AES-256-GCM encrypted `.json.enc` snapshots (or native SQLite/`pg_dump` dumps), validate/preview uploads, restore in `merge` or `overwrite` mode (requiring `RESTORE` confirmation while keeping `audit_logs` append-only), export non-secret config `.json`, and download a password-verified recovery `.env` containing encryption keys.
9. **Admin, Branding & Audit Logs:** Configure organization name, subtitle, and logo (PNG/JPG/WebP, max 2 MB); manage practices, teams, users, targets, and global/personal note templates; inspect and CSV-export append-only audit logs searchable by action, user name, email, or `PT-XXXX` record ID.
10. **Browser-Safe Keyboard Shortcuts:** Press `L` or `N` (Log Interaction), `/` (focus search), `G` then `D` / `F` / `P` / `R` / `A` (navigate to Dashboard, Follow-ups, Patients, Reports, Admin), `?` (cheat sheet), and `Esc` (close modals). Shortcuts ignore inputs and never override browser modifier combos.

---

## Technology Stack

- **Backend:** Python 3.12+, FastAPI, SQLAlchemy 2.0 Async, Alembic, Pydantic v2, `openpyxl`
- **Frontend:** Next.js 14 App Router (standalone output), TypeScript, Tailwind CSS, Lucide Icons
- **Database:** PostgreSQL 16 (UUID keys; SQLite supported for local testing)
- **Encryption & Security:** AES-256-GCM (`enc:v1:`) field encryption for patient phone numbers, account numbers, interaction notes, and SMTP passwords; HMAC-SHA256 blind indexes; Argon2id password/backup-code hashing; PHI-redacting structured logs; strict security and `Cache-Control: no-store` headers; validated `Origin` / `X-Forwarded-Host` on email reset/verification links
- **Containers:** Multi-stage Dockerfiles running as non-root users (`appuser` and `nextjs`), `WEB_CONCURRENCY` worker tuning, `--proxy-headers`, and built-in `/api/v1/health` + `/api/health` checks

---

## Directory Layout

```
├── .github/workflows/
│   ├── ci.yml                     # Pytest suite (PostgreSQL 16), Next.js build, and repo secret audit
│   └── docker-publish.yml         # Builds & publishes backend/frontend images to GHCR
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/      # Auth, setup, org, users, roles, audit, practices, teams, patients,
│   │   │                          # interactions, follow-ups, appointments, production, reports,
│   │   │                          # note templates, call sources, SMTP email, backup/restore
│   │   ├── cli/                   # bootstrap_admin.py CLI helper
│   │   ├── core/                  # Config, production secret guard, crypto, PHI-redacting logs, middleware
│   │   ├── db/                    # Async session, encrypted column types, startup seeding
│   │   ├── models/                # SQLAlchemy ORM models
│   │   ├── permissions/           # RBAC permission and role guards
│   │   ├── schemas/               # Pydantic v2 request/response validation schemas
│   │   └── services/              # Interaction locking, PT-XXXX codes, exports, SMTP, audit, rate limiting
│   ├── migrations/                # Alembic migrations (9 revisions; head: 20261226_0009)
│   ├── scripts/                   # ensure_schema.py, backfill_phi_encryption.py, decrypt_backup.py
│   ├── tests/                     # Backend pytest suite (14 test files, 28 tests)
│   └── Dockerfile                 # Python 3.12 runner (non-root appuser, multi-worker uvicorn)
├── frontend/
│   ├── app/                       # App Router pages (setup, login, change/reset-password, verify-email,
│   │                              # dashboards, follow-ups, patients, reports, admin) + /api/health & org proxy
│   ├── components/                # AppShell, Sidebar, Header, InteractionModal, CSV/Template/Auth modals
│   ├── features/                  # AuthContext and OrganizationContext
│   ├── hooks/                     # useKeyboardShortcuts.ts
│   ├── lib/                       # api.ts, date.ts (MM/DD/YYYY), toast.ts
│   ├── public/                    # Static assets directory for Next.js standalone Docker builds
│   └── Dockerfile                 # Standalone Next.js runner (non-root nextjs, Node /api/health check)
├── scripts/                       # backup_database.py, restore_database.py
├── .env.example                   # Production environment variable template
└── docker-compose.yml             # Stack using GHCR images with GitHub build contexts
```

---

## Deployment with Docker Compose

`docker-compose.yml` uses pre-built GHCR images (`pull_policy: always`) and GitHub repository URLs for build contexts, so it can be deployed directly in Dockge, Portainer, or Docker CLI without cloning first.

1. **Clone (optional if running via Dockge/Portainer):**
   ```bash
   git clone https://github.com/PR14-cell/patient-services.git
   cd patient-services
   ```
2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   Replace all placeholder secrets before launching. Generate strong keys with:
   ```bash
   openssl rand -hex 32      # SECRET_KEY and BLIND_INDEX_PEPPER
   openssl rand -base64 32   # ENCRYPTION_KEY_SECRET
   ```
   > **Important:** `docker-compose.yml` defaults `APP_ENV` to `development` if unset. Always set `APP_ENV=production` in `.env` so the backend enforces non-default secrets and disables interactive `/api/v1/docs`.
3. **Launch services:**
   ```bash
   docker compose up -d
   ```
   On first startup, the backend runs `scripts/ensure_schema.py` to initialize the schema safely across workers. Open the frontend URL to complete the first-time administrator setup wizard at `/setup`.
4. **Update later:**
   ```bash
   docker compose pull && docker compose up -d
   ```
   *(Or click **Update** in Dockge/Portainer.)*

### URLs & Default Ports

All services listen on standard ports (`0.0.0.0`) and the frontend proxies API requests through same-origin `/api/v1`, so the app works on `localhost`, any LAN IP, any public IP, or behind a reverse proxy without CORS issues.

- **Frontend:** `http://<host-or-ip>:3100` (configurable via `FRONTEND_PORT`)
- **Frontend Health:** `http://<host-or-ip>:3100/api/health`
- **Backend Health:** `http://<host-or-ip>:8100/api/v1/health` (configurable via `BACKEND_PORT`)
- **API Docs (non-production only):** `http://<host-or-ip>:8100/api/v1/docs`

### Key Environment Variables

| Variable | Description |
| :--- | :--- |
| `FRONTEND_PORT`, `BACKEND_PORT` | Host ports published by Docker Compose (defaults: `3100` / `8100`) |
| `IMAGE_TAG` | GHCR image tag to pull (default: `master`) |
| `APP_ENV`, `DEBUG` | Set `APP_ENV=production` and `DEBUG=false` for deployments (enforces secret guard, disables OpenAPI docs) |
| `REPORTING_TIMEZONE` | Organization work-date timezone (default: `America/New_York`) |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | PostgreSQL 16 connection credentials |
| `SECRET_KEY`, `ENCRYPTION_KEY_SECRET`, `BLIND_INDEX_PEPPER` | Required unique cryptographic keys (back up `ENCRYPTION_KEY_SECRET` — needed to decrypt `.json.enc` backups) |
| `WEB_CONCURRENCY` | Uvicorn worker count in the backend container (default: `2`) |
| `TRUSTED_PROXY_IPS`, `FORWARDED_ALLOW_IPS` | Reverse proxy IP/CIDR allowlist when running behind an external proxy (default: `127.0.0.1,::1` / `127.0.0.1`) |
| `CORS_ORIGINS`, `CORS_ORIGIN_REGEX` | Cross-origin allowlist (also used when validating email reset/verification link `Origin` headers) |
| `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_DOMAIN` | Set `COOKIE_SECURE=true` when serving over HTTPS; keep `false` for plain HTTP LAN access |
| `SMTP_*`, `APP_BASE_URL` | Optional fallback env vars for Gmail/SMTP (recommended: configure encrypted in `Admin > Email` instead, including `App Base URL`) |
| `UPLOAD_DIR` | Persistent upload directory inside the backend container (default: `/app/uploads`) |

> **Disaster Recovery Tip:** After setup, open `Admin > Database Backup`, download both an encrypted backup (`.json.enc`) and your password-verified **Recovery `.env`**, and store them separately in a secure password manager or encrypted vault.

---

## Local Verification

```bash
# Backend test suite (28 tests)
cd backend
pytest -q

# Frontend TypeScript check and production build
cd frontend
npm run typecheck
npm run build
```

*(Note: Run `npm run build` or `npx next typegen` first on a fresh checkout so Next.js generates `.next/types/` before `npm run typecheck`.)*
