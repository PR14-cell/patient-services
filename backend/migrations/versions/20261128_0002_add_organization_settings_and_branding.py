"""Add organization branding columns and organization_settings table

Revision ID: 20261128_0002
Revises: 20261119_0001
Create Date: 2026-11-28 13:45:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261128_0002"
down_revision: Union[str, None] = "20261119_0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column("organizations", sa.Column("subtitle", sa.String(length=255), nullable=True))
    op.add_column("organizations", sa.Column("logo_url", sa.Text(), nullable=True))

    op.create_table(
        "organization_settings",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("organization_id", sa.Uuid(), nullable=True),
        sa.Column("organization_name", sa.String(length=255), nullable=False),
        sa.Column("organization_subtitle", sa.String(length=255), nullable=True),
        sa.Column("logo_url", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_organization_settings_organization_id", "organization_settings", ["organization_id"])


def downgrade() -> None:
    op.drop_index("ix_organization_settings_organization_id", table_name="organization_settings")
    op.drop_table("organization_settings")
    op.drop_column("organizations", "logo_url")
    op.drop_column("organizations", "subtitle")
