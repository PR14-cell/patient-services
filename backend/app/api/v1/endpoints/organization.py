from fastapi import APIRouter, Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_client_ip, invalidate_inactivity_timeout_cache
from app.core.config import settings
from app.db.session import get_db
from app.models.organization import Organization, OrganizationSettings
from app.models.user import User
from app.permissions.rbac import require_permission
from app.schemas.organization import OrganizationRead, OrganizationUpdate
from app.services.audit_service import record_audit_event
from app.services.interaction_service import get_current_work_date

router = APIRouter(prefix="/organization", tags=["Organization & Branding"])


@router.get("", response_model=OrganizationRead, summary="Get Organization Branding and Work Date")
async def get_organization(
    db: AsyncSession = Depends(get_db),
):
    """
    Returns public/operational branding configuration including organization name,
    subtitle/tagline, logo URL, configured timezone, and today's authoritative organization work date.
    """
    settings_stmt = select(OrganizationSettings).limit(1)
    org_settings = (await db.execute(settings_stmt)).scalar_one_or_none()

    org_stmt = select(Organization).limit(1)
    org = (await db.execute(org_stmt)).scalar_one_or_none()

    name = "Patient Services Hub"
    subtitle = ""
    logo = None
    phone = None
    email = None
    org_id = None
    inactivity_timeout = 15

    if org_settings:
        name = org_settings.organization_name or name
        subtitle = org_settings.organization_subtitle or subtitle
        logo = org_settings.logo_url
        org_id = org_settings.id
        inactivity_timeout = getattr(org_settings, "inactivity_timeout_minutes", None) or 15
    elif org:
        name = org.name or name
        subtitle = getattr(org, "subtitle", None) or subtitle
        logo = getattr(org, "logo_url", None)
        org_id = org.id

    if org:
        phone = org.phone
        email = org.email

    return OrganizationRead(
        id=org_id,
        organization_name=name,
        organization_subtitle=subtitle,
        logo_url=logo,
        phone=None,
        email=None,
        reporting_timezone=settings.REPORTING_TIMEZONE,
        current_work_date=get_current_work_date(),
        inactivity_timeout_minutes=inactivity_timeout,
    )


@router.patch("", response_model=OrganizationRead, summary="Update Organization Branding & Logo")
async def update_organization_branding(
    update_in: OrganizationUpdate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("users:manage")),
):
    """
    Updates the organization name, subtitle, and logo URL.
    Restricted to Administrative personnel. Generates an immutable audit log.
    """
    req_id = getattr(request.state, "request_id", None)
    ip = get_client_ip(request)

    # Fetch or create settings
    settings_stmt = select(OrganizationSettings).limit(1)
    org_settings = (await db.execute(settings_stmt)).scalar_one_or_none()

    org_stmt = select(Organization).limit(1)
    org = (await db.execute(org_stmt)).scalar_one_or_none()

    if not org_settings:
        org_settings = OrganizationSettings(
            organization_id=org.id if org else None,
            organization_name=update_in.organization_name or (org.name if org else "Patient Services Hub"),
            organization_subtitle=update_in.organization_subtitle or "",
            logo_url=update_in.logo_url,
            inactivity_timeout_minutes=update_in.inactivity_timeout_minutes or 15,
        )
        db.add(org_settings)
    else:
        if update_in.organization_name is not None:
            org_settings.organization_name = update_in.organization_name.strip()
        if update_in.organization_subtitle is not None:
            org_settings.organization_subtitle = update_in.organization_subtitle.strip()
        if update_in.logo_url is not None:
            # Allow clearing logo if empty string or None
            org_settings.logo_url = update_in.logo_url if update_in.logo_url.strip() else None
        if update_in.inactivity_timeout_minutes is not None:
            org_settings.inactivity_timeout_minutes = update_in.inactivity_timeout_minutes

    # Keep Organization table in sync
    if org:
        if update_in.organization_name is not None:
            org.name = update_in.organization_name.strip()
        if update_in.organization_subtitle is not None:
            org.subtitle = update_in.organization_subtitle.strip()
        if update_in.logo_url is not None:
            org.logo_url = update_in.logo_url if update_in.logo_url.strip() else None

    await db.flush()

    # Immutable Audit Log
    await record_audit_event(
        db=db,
        action="ORGANIZATION_BRANDING_UPDATED",
        entity_type="organization_settings",
        entity_id=str(org_settings.id),
        user_id=current_user.id,
        new_values={
            "new_name": org_settings.organization_name,
            "has_logo": bool(org_settings.logo_url),
            "inactivity_timeout_minutes": getattr(org_settings, "inactivity_timeout_minutes", 15),
        },
        ip_address=ip,
        request_id=req_id,
    )

    await db.commit()
    await db.refresh(org_settings)
    invalidate_inactivity_timeout_cache()

    return OrganizationRead(
        id=org_settings.id,
        organization_name=org_settings.organization_name,
        organization_subtitle=org_settings.organization_subtitle,
        logo_url=org_settings.logo_url,
        phone=org.phone if org else None,
        email=org.email if org else None,
        reporting_timezone=settings.REPORTING_TIMEZONE,
        current_work_date=get_current_work_date(),
        inactivity_timeout_minutes=getattr(org_settings, "inactivity_timeout_minutes", 15) or 15,
    )
