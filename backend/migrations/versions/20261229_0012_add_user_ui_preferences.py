"""Add ui_preferences JSON column to users for saved per-login defaults

Revision ID: 20261229_0012
Revises: 20261229_0011
Create Date: 2026-12-29 06:30:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261229_0012"
down_revision: Union[str, None] = "20261229_0011"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "users" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("users")}
        if "ui_preferences" not in cols:
            json_type = sa.JSON()
            with op.batch_alter_table("users") as batch_op:
                batch_op.add_column(sa.Column("ui_preferences", json_type, nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    if "users" in insp.get_table_names():
        cols = {c["name"] for c in insp.get_columns("users")}
        if "ui_preferences" in cols:
            with op.batch_alter_table("users") as batch_op:
                batch_op.drop_column("ui_preferences")
