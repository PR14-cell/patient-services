from fastapi import APIRouter

from app.api.v1.endpoints import (
    admin_ops,
    appointments,
    audit,
    auth,
    call_sources,
    email_settings,
    follow_ups,
    health,
    installation,
    interactions,
    note_templates,
    organization,
    patients,
    practices,
    production,
    reports,
    roles,
    teams,
    users,
)

api_router = APIRouter()

# Core & Infrastructure
api_router.include_router(health.router)
api_router.include_router(installation.router)
api_router.include_router(organization.router)
api_router.include_router(organization.router, prefix="/admin", tags=["Organization & Branding"])
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(roles.router)
api_router.include_router(audit.router)

# Operational Hub Domain
api_router.include_router(practices.router)
api_router.include_router(teams.router)
api_router.include_router(patients.router)
api_router.include_router(interactions.router)
api_router.include_router(follow_ups.router)
api_router.include_router(appointments.router)
api_router.include_router(production.router)
api_router.include_router(reports.router)
api_router.include_router(note_templates.router)
api_router.include_router(call_sources.router)
api_router.include_router(admin_ops.router)
api_router.include_router(email_settings.router)
