import logging
from typing import Callable, Set
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_active_user
from app.db.session import get_db
from app.models.user import User

logger = logging.getLogger(__name__)


def get_user_permissions(user: User) -> Set[str]:
    """Flattens all permission keys across all roles assigned to the user."""
    perms = set()
    for role in user.roles:
        for perm in role.permissions:
            perms.add(perm.permission_key)
    return perms


def require_permission(required_perm: str) -> Callable:
    """FastAPI route dependency enforcing granular permission keys."""
    async def permission_checker(
        request: Request,
        current_user: User = Depends(get_current_active_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        user_roles = {r.name.lower() for r in current_user.roles}
        if "admin" in user_roles:
            return current_user
        user_perms = get_user_permissions(current_user)
        if required_perm not in user_perms:
            logger.warning(
                "Access denied for user %s. Required permission: %s. Available: %s",
                current_user.id,
                required_perm,
                user_perms,
            )
            try:
                from app.services.audit_service import record_audit_event
                req_id = getattr(request.state, "request_id", None) if hasattr(request, "state") else None
                ip = request.client.host if request.client else None
                await record_audit_event(
                    db=db,
                    action="UNAUTHORIZED_API_ACCESS_DENIED",
                    entity_type="Permission",
                    entity_id=required_perm,
                    user_id=current_user.id,
                    ip_address=ip,
                    request_id=req_id,
                    new_values={
                        "required_permission": required_perm,
                        "endpoint": str(request.url.path),
                        "method": request.method,
                    },
                )
                await db.commit()
            except Exception as e:
                logger.error("Failed to log unauthorized access audit event: %s", str(e))

            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied: Missing required permission '{required_perm}'.",
            )
        return current_user

    return permission_checker


def require_role(required_role_name: str) -> Callable:
    """FastAPI route dependency requiring specific role name."""
    async def role_checker(
        request: Request,
        current_user: User = Depends(get_current_active_user),
        db: AsyncSession = Depends(get_db),
    ) -> User:
        role_names = {r.name.lower() for r in current_user.roles}
        if required_role_name.lower() not in role_names:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Access denied: Requires '{required_role_name}' role.",
            )
        return current_user

    return role_checker
