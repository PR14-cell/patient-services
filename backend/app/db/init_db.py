import logging
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.organization import Organization
from app.models.practice import Practice
from app.models.rbac import Permission, Role

logger = logging.getLogger(__name__)

DEFAULT_PERMISSIONS = [
    ("users:read", "View user accounts and profiles"),
    ("users:manage", "Provision, update, or deactivate user accounts"),
    ("roles:manage", "Manage system roles and permissions"),
    ("audit:read", "Access immutable audit trail and security logs"),
    ("security:manage", "Configure system security policies and MFA"),
    ("practices:read", "View healthcare practices and facilities"),
    ("practices:manage", "Create and configure healthcare practices"),
    ("teams:read", "View operational teams and rosters"),
    ("teams:manage", "Create and manage employee teams"),
    ("patients:read", "Search and view patient records and history"),
    ("patients:create", "Register new patient records"),
    ("patients:update", "Update existing patient details"),
    ("interactions:read", "View patient interaction history"),
    ("interactions:create", "Record incoming and outgoing patient interactions"),
    ("followups:read", "View prioritized follow-up and callback queue"),
    ("followups:create", "Create follow-up tasks and callbacks"),
    ("followups:manage", "Reassign, update, or cancel follow-up tasks"),
    ("appointments:read", "View scheduled appointments"),
    ("appointments:manage", "Book, reschedule, or cancel patient appointments"),
    ("production:read:own", "View own employee daily production and targets"),
    ("production:read:team", "View team daily production and metrics"),
    ("production:read:all", "View organization-wide production analytics"),
    ("production:targets:manage", "Set employee and team daily production targets"),
    ("production:correct", "Perform supervisory corrections on production attribution"),
    ("reports:export", "Export interaction history and production workbooks to Excel"),
]

DEFAULT_ROLES = [
    (
        "admin",
        "System Administrator with full access across all operations and configuration",
        True,
        [p[0] for p in DEFAULT_PERMISSIONS],
    ),
    (
        "management",
        "Operational Manager / Supervisor with team oversight, target management, and reports",
        True,
        [
            "users:read", "audit:read",
            "practices:read", "teams:read", "teams:manage",
            "patients:read", "patients:create", "patients:update",
            "interactions:read", "interactions:create",
            "followups:read", "followups:create", "followups:manage",
            "appointments:read", "appointments:manage",
            "production:read:own", "production:read:team", "production:read:all",
            "production:targets:manage", "production:correct",
            "reports:export",
        ],
    ),
    (
        "employee",
        "Patient Services Employee handling lookups, calls, follow-ups, and daily interactions",
        True,
        [
            "practices:read",
            "patients:read", "patients:create", "patients:update",
            "interactions:read", "interactions:create",
            "followups:read", "followups:create",
            "appointments:read",
            "production:read:own",
        ],
    ),
]


async def seed_roles_and_permissions(db: AsyncSession) -> None:
    """Seeds default permissions, roles, and organizations if not present."""
    # 1. Seed Permissions
    for perm_key, desc in DEFAULT_PERMISSIONS:
        stmt = select(Permission).where(Permission.permission_key == perm_key)
        existing = (await db.execute(stmt)).scalar_one_or_none()
        if not existing:
            perm = Permission(permission_key=perm_key, description=desc)
            db.add(perm)
    await db.flush()

    # 2. Seed Roles
    for role_name, role_desc, is_system, role_perms in DEFAULT_ROLES:
        stmt = select(Role).options(selectinload(Role.permissions)).where(Role.name == role_name)
        existing_role = (await db.execute(stmt)).scalar_one_or_none()

        perm_objs = (
            await db.execute(select(Permission).where(Permission.permission_key.in_(role_perms)))
        ).scalars().all()

        if not existing_role:
            new_role = Role(
                name=role_name,
                description=role_desc,
                is_system_role=is_system,
                permissions=list(perm_objs),
            )
            db.add(new_role)
        else:
            existing_role.permissions = list(perm_objs)
    await db.flush()

    # 3. Seed Default Organization
    org_stmt = select(Organization).limit(1)
    org = (await db.execute(org_stmt)).scalar_one_or_none()
    if not org:
        org = Organization(
            name="Patient Services Hub",
            subtitle="Healthcare Operations & Production Portal",
            address="100 Enterprise Way",
            city="Phoenix",
            state="AZ",
            zip_code="85001",
            phone="800-555-0199",
            email="operations@patientserviceshub.example",
        )
        db.add(org)
        await db.flush()
    elif org.name == "The Billing Tree":
        org.name = "Patient Services Hub"
        org.subtitle = "Healthcare Operations & Production Portal"
        await db.flush()

    # 4. Seed Organization Settings
    from app.models.organization import OrganizationSettings
    settings_stmt = select(OrganizationSettings).limit(1)
    org_settings = (await db.execute(settings_stmt)).scalar_one_or_none()
    if not org_settings:
        org_settings = OrganizationSettings(
            organization_id=org.id,
            organization_name=org.name or "Patient Services Hub",
            organization_subtitle=org.subtitle or "Healthcare Operations & Production Portal",
            logo_url=None,
        )
        db.add(org_settings)
        await db.flush()
    elif org_settings.organization_name == "The Billing Tree":
        org_settings.organization_name = "Patient Services Hub"
        org_settings.organization_subtitle = "Healthcare Operations & Production Portal"
        await db.flush()

    # 5. Seed Default Practice
    practice_stmt = select(Practice).where(Practice.organization_id == org.id).limit(1)
    practice = (await db.execute(practice_stmt)).scalar_one_or_none()
    if not practice:
        practice = Practice(
            organization_id=org.id,
            name="Main Medical Center",
            practice_code="MAIN-MED",
            phone="800-555-0100",
            email="clinic@patientserviceshub.example",
            city="Phoenix",
            state="AZ",
            time_zone="America/New_York",
        )
        db.add(practice)
        await db.flush()
    elif "The Billing Tree" in practice.name or practice.practice_code == "TBT-MAIN":
        practice.name = "Main Medical Center"
        practice.practice_code = "MAIN-MED"
        await db.flush()

    # 6. Seed Default Note Templates
    from app.models.note_template import NoteTemplate
    default_templates = [
        ("Left Voicemail", "Left voicemail requesting a callback regarding upcoming appointment.", "Outreach"),
        ("Confirmed Appointment", "Spoke with patient and confirmed scheduled appointment date and time.", "Scheduling"),
        ("Insurance Verification Pending", "Follow-up needed; insurance verification is currently pending.", "Billing"),
        ("Requested Callback", "Patient requested a callback at a more convenient time.", "Follow-up"),
    ]
    existing_tpl_count = (await db.execute(select(NoteTemplate.id).limit(1))).scalar_one_or_none()
    if not existing_tpl_count:
        for title, content, category in default_templates:
            db.add(NoteTemplate(title=title, content=content, category=category, is_active=True))
        await db.flush()

    await db.commit()
