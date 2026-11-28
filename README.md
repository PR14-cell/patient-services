# Patient Services Operations Hub
### Healthcare Operations & Daily Production Tracking Platform
**Organization:** Configurable (Default: Patient Services Hub)  
**Version:** 1.0.0 (Production Architecture)

---

## 1. System Overview

The **Patient Services Operations Hub** is an enterprise healthcare operations and employee daily production application with dynamic organization branding.

It streamlines four core operational areas:
1. **Quick Patient Lookup & Interaction Entry:** Pre-entry lookup by account or phone number, shared phone disambiguation, and single-screen touchpoint logging.
2. **Automated Call Attempt Sequencing:** Backend-enforced sequential attempt numbers for outbound campaigns without front-end tampering or concurrency collisions.
3. **Daily Production Deduplication:** Transactionally enforcing that **one patient generates at most one patient-level production credit per organization work date** (`organization_id + patient_id + work_date`), while retaining all individual interactions in patient history.
4. **Prioritized Follow-up & Callback Queues:** Real-time queues ordered by Overdue $\rightarrow$ Due Today $\rightarrow$ Upcoming with seamless transition into new interactions.
5. **Dual Server-Side Excel Exports:** Comprehensive non-deduplicated interaction history exports and qualifying daily production exports.

---

## 2. Technology Stack

- **Backend API:** Python 3.12+, FastAPI 0.115+, SQLAlchemy 2.0 Async, Alembic migrations, Pydantic v2.
- **Frontend Portal:** Next.js 14 App Router, TypeScript 5.7+, Tailwind CSS, Lucide Icons, Recharts.
- **Data Persistence:** PostgreSQL 16 (UUID primary keys, AES-256-GCM encrypted PHI, HMAC-SHA256 blind indexing, GIN trigram indexes).
- **Security & Compliance:** Argon2id password hashing, HttpOnly SameSite=Lax session cookies, 60-minute inactivity workstation locking, Double Submit Cookie CSRF defense, and append-only immutable audit logs.
- **Container Infrastructure:** Multi-stage Dockerfiles running as unprivileged non-root users (`appuser:1001` and `nextjs:1001`).

---

## 3. Directory Layout

```
├── .github/workflows/ci.yml       # GitHub Actions CI: Pytest (24 tests), Next.js build
├── backend/                       # FastAPI application & Alembic migrations
│   ├── app/
│   │   ├── api/                   # API routes, dependencies, and v1 endpoints
│   │   ├── core/                  # Security (Argon2id, AES-256), logging, config
│   │   ├── db/                    # Async session, Base model, and init scripts
│   │   ├── models/                # SQLAlchemy domain entities
│   │   ├── schemas/               # Pydantic v2 validation models
│   │   ├── services/              # Business logic (production deduplication, rate limits)
│   │   └── main.py                # FastAPI app entry point
│   ├── migrations/                # Alembic database migration scripts
│   ├── tests/                     # Acceptance test suite (24 scenarios)
│   └── Dockerfile                 # Python 3.12 runner (non-root appuser)
├── frontend/                      # Next.js 14 application
│   ├── app/                       # App Router pages (Dashboard, Patients, Follow-ups, etc.)
│   ├── components/                # Layout shells, Lookup modal, Entry modal
│   ├── features/auth/             # AuthContext and session state
│   ├── lib/                       # API client, utilities, navigation rules
│   └── Dockerfile                 # Standalone Next.js production runner
├── scripts/                       # Database backup and restore utilities
├── docker-compose.yml             # Local & staging container stack
└── README.md                      # Documentation
```

---

## 4. Quickstart with Docker Compose

1. **Configure Environment:**
   ```bash
   cp .env.example .env
   ```
2. **Launch Services:**
   ```bash
   docker compose up -d --build
   ```
3. **Access Application:**
   - Frontend: [http://localhost:3000](http://localhost:3000)
   - Backend API Docs: [http://localhost:8000/docs](http://localhost:8000/docs)
   - First-time launch automatically redirects to `/setup` to initialize the primary Administrator account.
