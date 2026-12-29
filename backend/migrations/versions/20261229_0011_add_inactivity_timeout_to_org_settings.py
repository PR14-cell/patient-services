"""Add inactivity_timeout_minutes to organization_settings

Revision ID: 20261229_0011
Revises: 20261228_0010
Create Date: 2026-12-29 06:00:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261229_0011"
down_revision: Union[str, None] = "20261228_0010"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "organization_settings" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("organization_settings")}
        if "inactivity_timeout_minutes" not in cols:
            with op.batch_alter_table("organization_settings") as batch_op:
                batch_op.add_column(
                    sa.Column("inactivity_timeout_minutes", sa.Integer(), nullable=False, server_default="15")
                )


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "organization_settings" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("organization_settings")}
        if "inactivity_timeout_minutes" in cols:
            with op.batch_alter_table("organization_settings") as batch_op:
                batch_op.drop_column("inactivity_timeout_minutes")
