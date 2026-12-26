"""Add user_id ownership column to note_templates

Revision ID: 20261226_0005
Revises: 20261226_0004
Create Date: 2026-12-26 18:25:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261226_0005"
down_revision: Union[str, None] = "20261226_0004"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("note_templates") as batch_op:
        batch_op.add_column(sa.Column("user_id", sa.Uuid(), nullable=True))
        batch_op.create_index("ix_note_templates_user_id", ["user_id"])
        batch_op.create_foreign_key(
            "fk_note_templates_user_id_users",
            "users",
            ["user_id"],
            ["id"],
            ondelete="CASCADE",
        )


def downgrade() -> None:
    with op.batch_alter_table("note_templates") as batch_op:
        batch_op.drop_constraint("fk_note_templates_user_id_users", type_="foreignkey")
        batch_op.drop_index("ix_note_templates_user_id")
        batch_op.drop_column("user_id")
