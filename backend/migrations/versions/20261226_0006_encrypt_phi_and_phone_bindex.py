"""Add phone_number_bindex/last4 and widen phone_number for AES-256-GCM ciphertext

Revision ID: 20261226_0006
Revises: 20261226_0005
Create Date: 2026-12-26 18:30:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261226_0006"
down_revision: Union[str, None] = "20261226_0005"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("patients") as batch_op:
        batch_op.alter_column(
            "phone_number",
            existing_type=sa.String(length=50),
            type_=sa.String(length=512),
            existing_nullable=False,
        )
        batch_op.add_column(sa.Column("phone_number_bindex", sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column("phone_number_last4", sa.String(length=4), nullable=True))
        batch_op.create_index("ix_patients_phone_number_bindex", ["phone_number_bindex"])
        batch_op.create_index("ix_patients_phone_number_last4", ["phone_number_last4"])


def downgrade() -> None:
    with op.batch_alter_table("patients") as batch_op:
        batch_op.drop_index("ix_patients_phone_number_last4")
        batch_op.drop_index("ix_patients_phone_number_bindex")
        batch_op.drop_column("phone_number_last4")
        batch_op.drop_column("phone_number_bindex")
        batch_op.alter_column(
            "phone_number",
            existing_type=sa.String(length=512),
            type_=sa.String(length=50),
            existing_nullable=False,
        )
