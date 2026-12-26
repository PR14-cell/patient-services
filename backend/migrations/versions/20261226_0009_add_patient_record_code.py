"""Add non-PHI record_code column (PT-1001, ...) to patients

Revision ID: 20261226_0009
Revises: 20261226_0008
Create Date: 2026-12-26 20:13:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261226_0009"
down_revision: Union[str, None] = "20261226_0008"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("patients") as batch_op:
        batch_op.add_column(sa.Column("record_code", sa.String(length=20), nullable=True))
        batch_op.create_index("ix_patients_record_code", ["record_code"], unique=True)

    # Backfill existing patients sequentially in creation order
    bind = op.get_bind()
    rows = bind.execute(sa.text("SELECT id FROM patients WHERE record_code IS NULL ORDER BY created_at ASC")).fetchall()
    for idx, row in enumerate(rows, start=1001):
        bind.execute(
            sa.text("UPDATE patients SET record_code = :code WHERE id = :id"),
            {"code": f"PT-{idx}", "id": row[0]},
        )


def downgrade() -> None:
    with op.batch_alter_table("patients") as batch_op:
        batch_op.drop_index("ix_patients_record_code")
        batch_op.drop_column("record_code")
