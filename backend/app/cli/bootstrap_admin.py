import argparse
import asyncio
import os
import sys
from sqlalchemy import func, select

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.core.security import hash_password, validate_password_strength
from app.db.base import Base
from app.db.init_db import seed_roles_and_permissions
from app.db.session import AsyncSessionLocal, async_engine
from app.models.rbac import Role
from app.models.user import User
from app.services.audit_service import record_audit_event


async def bootstrap_admin(email: str, full_name: str, password: str) -> None:
    # Ensure all tables exist
    async with async_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

    async with AsyncSessionLocal() as db:
        # Seed permissions, roles, and default organization
        await seed_roles_and_permissions(db)

        # Check if an Admin already exists
        admin_check_stmt = (
            select(func.count(User.id))
            .join(User.roles)
            .where(Role.name == "admin")
        )
        existing_admins = (await db.execute(admin_check_stmt)).scalar() or 0
        if existing_admins > 0:
            print("[ERROR] Bootstrap refused: A System Administrator already exists.")
            sys.exit(1)

        valid, err_msg = validate_password_strength(password)
        if not valid:
            print(f"[ERROR] Insecure password: {err_msg}")
            sys.exit(1)

        admin_role_stmt = select(Role).where(Role.name == "admin")
        admin_role = (await db.execute(admin_role_stmt)).scalar_one_or_none()
        if not admin_role:
            print("[ERROR] Role 'admin' not found.")
            sys.exit(1)

        clean_email = email.lower().strip()
        new_admin = User(
            full_name=full_name.strip(),
            email=clean_email,
            password_hash=hash_password(password),
            employee_code="ADMIN-001",
            is_active=True,
            is_verified=True,
            must_change_password=False,
            mfa_enabled=False,
            roles=[admin_role],
        )
        db.add(new_admin)
        await db.flush()

        await record_audit_event(
            db,
            action="ADMIN_BOOTSTRAP",
            entity_type="User",
            entity_id=str(new_admin.id),
            user_id=new_admin.id,
            target_user_id=new_admin.id,
            new_values={
                "email": new_admin.email,
                "full_name": new_admin.full_name,
                "role": "admin",
            },
        )
        await db.commit()
        print("=================================================================")
        print(" [SUCCESS] System Administrator Bootstrapped Successfully")
        print("=================================================================")
        print(f" ID:         {new_admin.id}")
        print(f" Name:       {new_admin.full_name}")
        print(f" Email:      {new_admin.email}")
        print(f" Role:       System Administrator (admin)")
        print("=================================================================")


def main():
    parser = argparse.ArgumentParser(description="Bootstrap initial System Administrator account.")
    parser.add_argument("--email", default=os.getenv("INITIAL_ADMIN_EMAIL", "admin@thebillingtree.example"), help="Admin email")
    parser.add_argument("--name", default=os.getenv("INITIAL_ADMIN_NAME", "System Administrator"), help="Admin name")
    parser.add_argument("--password", default=os.getenv("INITIAL_ADMIN_PASSWORD", "AdminPassword123!"), help="Admin password")
    args = parser.parse_args()

    asyncio.run(bootstrap_admin(args.email, args.name, args.password))


if __name__ == "__main__":
    main()
