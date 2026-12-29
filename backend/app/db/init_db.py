import logging
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.organization import Organization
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
            "appointments:read", "appointments:manage",
            "production:read:own",
        ],
    ),
]


async def seed_roles_and_permissions(db: AsyncSession) -> None:
    """Seeds default permissions, roles, and clean organization defaults if not present."""
    # Serialize concurrent worker startups on PostgreSQL to prevent duplicate-key races
    bind = db.get_bind()
    if bind is not None and bind.dialect.name == "postgresql":
        await db.execute(text("SELECT pg_advisory_xact_lock(74190262)"))

    # 1. Seed Permissions in bulk (single SELECT)
    existing_perms = {
        p.permission_key: p for p in (await db.execute(select(Permission))).scalars().all()
    }
    for perm_key, desc in DEFAULT_PERMISSIONS:
        if perm_key not in existing_perms:
            perm = Permission(permission_key=perm_key, description=desc)
            db.add(perm)
            existing_perms[perm_key] = perm
    await db.flush()

    # 2. Seed Roles in bulk (single SELECT)
    existing_roles = {
        r.name: r
        for r in (await db.execute(select(Role).options(selectinload(Role.permissions)))).scalars().all()
    }
    for role_name, role_desc, is_system, role_perms in DEFAULT_ROLES:
        perm_objs = [existing_perms[k] for k in role_perms if k in existing_perms]
        existing_role = existing_roles.get(role_name)
        if not existing_role:
            new_role = Role(
                name=role_name,
                description=role_desc,
                is_system_role=is_system,
                permissions=perm_objs,
            )
            db.add(new_role)
        else:
            existing_role.permissions = perm_objs
    await db.flush()

    # 3. Seed Default Organization (clean, zero sample contact data)
    org_stmt = select(Organization).limit(1)
    org = (await db.execute(org_stmt)).scalar_one_or_none()
    if not org:
        org = Organization(
            name="Patient Services Hub",
            subtitle="",
        )
        db.add(org)
        await db.flush()

    # 4. Seed Organization Settings
    from app.models.organization import OrganizationSettings
    settings_stmt = select(OrganizationSettings).limit(1)
    org_settings = (await db.execute(settings_stmt)).scalar_one_or_none()
    if not org_settings:
        org_settings = OrganizationSettings(
            organization_id=org.id,
            organization_name=org.name or "Patient Services Hub",
            organization_subtitle=org.subtitle or "",
            logo_url=None,
        )
        db.add(org_settings)
        await db.flush()

    # 5. Seed Default Note Templates (generic starter presets; editable/removable per user)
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
