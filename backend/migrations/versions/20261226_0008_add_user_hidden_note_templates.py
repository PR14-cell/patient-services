"""Add hidden_note_template_ids JSON column on users

Revision ID: 20261226_0008
Revises: 20261226_0007
Create Date: 2026-12-26 18:36:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261226_0008"
down_revision: Union[str, None] = "20261226_0007"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.add_column(sa.Column("hidden_note_template_ids", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_column("hidden_note_template_ids")
