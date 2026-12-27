# Patient Services Operations Hub

Patient Services Operations Hub is a healthcare operations and daily production tracking application with configurable organization branding.

- **Repository:** https://github.com/PR14-cell/patient-services.git
- **Version:** 1.0.0

---

## Core Features

1. **Patient Lookup & Interaction Logging:** Live autocomplete search by name, account number, or phone number, duplicate warnings during intake, structured Call Source presets, call outcomes (including `Others`), and an inline **Previous Logs** panel showing past notes and timestamps.
2. **Automated Attempt Sequencing:** Backend-enforced outbound attempt numbers under transactional row locking so concurrent requests cannot collide.
3. **Daily Production Tracking:** Enforces at most one patient-level production credit per organization work date (`organization_id + patient_id + work_date`), while keeping every interaction in immutable history. Supports custom `From`–`To` date ranges, quick presets (`Today`, `Yesterday`, `This Week`, `This Month`, `30 Days`), scaled multi-day targets, outcome breakdowns, and supervisor credit reassignment.
4. **Follow-up Queues & Appointments:** Overdue, Due Today, and Upcoming queues with sidebar overdue counts, a **Team Queue** view with reassign and cancel actions for managers/admins, and patient appointment history inside the Patients drawer.
5. **Role-Scoped Excel Exports:** Non-blocking server-side `.xlsx` exports (10,000-row cap) for Interaction History and Daily Production. Employees can export their own records (with patient contact PII masked); managers and admins with `reports:export` can export across teams and practices.
6. **Admin & Branding Console:** Configure organization name, subtitle, and logo; create, edit, and activate/deactivate practices, teams, and users (deactivation revokes active sessions); manage production targets; and review audit logs.

---

## Technology Stack

- **Backend:** Python 3.12+, FastAPI, SQLAlchemy 2.0 Async, Alembic, Pydantic v2, `openpyxl`
- **Frontend:** Next.js 14 App Router, TypeScript, Tailwind CSS, Lucide Icons
- **Database:** PostgreSQL 16 (UUID keys, AES-256-GCM encrypted account numbers, HMAC-SHA256 blind indexing)
- **Security:** Argon2id password hashing, HttpOnly session cookies, 60-minute inactivity lock, strict Double Submit Cookie CSRF enforcement, account-password change modal, and append-only audit logs
- **Containers:** Multi-stage Dockerfiles running as non-root users (`appuser` and `nextjs`), with `WEB_CONCURRENCY` worker tuning and `--proxy-headers`

---

## Directory Layout

```
├── .github/workflows/
│   ├── ci.yml                     # Pytest suite, Next.js build, and repo audit
│   └── docker-publish.yml         # Builds & publishes backend/frontend images to GHCR
├── backend/
│   ├── app/
│   │   ├── api/v1/endpoints/      # Auth, patients, interactions, follow-ups, production, reports, admin, audit
│   │   ├── core/                  # Config, production secret guard, security, logging, middleware
│   │   ├── db/                    # Async session, base models, seed/init
│   │   ├── models/                # SQLAlchemy entities
│   │   ├── schemas/               # Pydantic v2 schemas
│   │   └── services/              # Interaction locking, Excel exports, audit, rate limiting
│   ├── migrations/                # Alembic migrations
│   ├── tests/                     # Backend pytest suite (11 tests)
│   └── Dockerfile                 # Python 3.12 runner (non-root appuser, multi-worker uvicorn)
├── frontend/
│   ├── app/                       # App Router pages (login, setup, dashboards, patients, follow-ups, reports, admin)
│   ├── components/                # AppShell, Sidebar, Header, InteractionModal, modals, UI helpers
│   ├── features/                  # AuthContext and OrganizationContext
│   ├── lib/                       # API client and toast helper
│   ├── public/                    # Static assets directory for Next.js standalone Docker builds
│   └── Dockerfile                 # Standalone Next.js runner (non-root nextjs)
├── scripts/                       # Backup, restore, and demo seed scripts
└── docker-compose.yml             # Stack pulling build contexts directly from GitHub
```

---

## Deployment with Docker Compose

`docker-compose.yml` uses the GitHub repository URLs directly for the `backend` and `frontend` build contexts, so it can be deployed standalone in Dockge, Portainer, or Docker CLI without cloning the repository first.

1. **Clone (optional if running via Dockge/Portainer):**
   ```bash
   git clone https://github.com/PR14-cell/patient-services.git
   cd patient-services
   ```
2. **Configure environment:**
   ```bash
   cp .env.example .env
   ```
   When running with `APP_ENV=production`, the backend refuses to start if placeholder values are still set for `SECRET_KEY`, `ENCRYPTION_KEY_SECRET`, `BLIND_INDEX_PEPPER`, or the `POSTGRES_PASSWORD` in `DATABASE_URL`.
3. **Launch services:**
   ```bash
   docker compose up -d --build
   ```
4. **Update later:**
   ```bash
   docker compose pull && docker compose up -d
   ```
   (Or click **Update** in Dockge/Portainer—`docker-compose.yml` uses `pull_policy: always` with the pre-built GHCR images.)

### Reverse Proxy & Networking (HTTPS Only)

No plain HTTP ports are published on the host (`0.0.0.0`) by default—only internal container ports are exposed (`frontend:3001`, `backend:8000`). Attach Nginx Proxy Manager (or your reverse proxy) to the external network configured by `PROXY_NETWORK` (default: `ix-nginx-proxy-manager_default`):

- **Scheme:** `http`
- **Forward Hostname / IP:** `patient_hub_frontend`
- **Forward Port:** `3001`
- **Force SSL:** `ON`

To use the optional bundled Caddy TLS proxy instead of Nginx Proxy Manager:
```bash
docker compose --profile caddy up -d
```

### Key Environment Variables

| Variable | Description |
| :--- | :--- |
| `PROXY_NETWORK` | External Docker network shared with Nginx Proxy Manager (default: `ix-nginx-proxy-manager_default`) |
| `FORCE_HTTPS` | Redirect/reject plain HTTP traffic forwarded by the proxy (default: `true`) |
| `APP_ENV` | `development` or `production` (enforces non-default secrets and strict DB startup in production) |
| `REPORTING_TIMEZONE` | Organization work-date timezone (default: `America/New_York`) |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | PostgreSQL connection credentials |
| `SECRET_KEY`, `ENCRYPTION_KEY_SECRET`, `BLIND_INDEX_PEPPER` | Required strong unique secrets for production |
| `WEB_CONCURRENCY` | Uvicorn worker count in the backend container (default: `2`) |
| `CORS_ORIGINS`, `CORS_ORIGIN_REGEX` | Cross-origin settings if calling the backend port directly |
| `COOKIE_SECURE`, `COOKIE_SAMESITE` | Set `COOKIE_SECURE=true` when serving over HTTPS |

---

## Local Verification

```bash
# Backend tests
cd backend
pytest -q

# Frontend typecheck and production build
cd frontend
npx tsc --noEmit
npm run build
```
