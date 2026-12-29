"""Add patient insurance_name, appointment workflow fields, and appointment_history

Revision ID: 20261228_0010
Revises: 20261226_0009
Create Date: 2026-12-28 06:20:00

"""
from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa

revision: str = "20261228_0010"
down_revision: Union[str, None] = "20261226_0009"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_tables = set(insp.get_table_names())

    # 1. patients.insurance_name (legacy address columns preserved untouched)
    pat_cols = {c["name"] for c in insp.get_columns("patients")} if "patients" in existing_tables else set()
    if "insurance_name" not in pat_cols:
        with op.batch_alter_table("patients") as batch_op:
            batch_op.add_column(sa.Column("insurance_name", sa.String(length=150), nullable=True))
            batch_op.create_index("ix_patients_insurance_name", ["insurance_name"], unique=False)

    # 2. appointments lifecycle fields
    appt_cols = {c["name"] for c in insp.get_columns("appointments")} if "appointments" in existing_tables else set()
    if appt_cols:
        with op.batch_alter_table("appointments") as batch_op:
            if "assigned_user_id" not in appt_cols:
                batch_op.add_column(sa.Column("assigned_user_id", sa.Uuid(as_uuid=True), nullable=True))
                batch_op.create_index("ix_appointments_assigned_user_id", ["assigned_user_id"], unique=False)
                batch_op.create_foreign_key(
                    "fk_appointments_assigned_user_id", "users", ["assigned_user_id"], ["id"], ondelete="SET NULL"
                )
            if "booking_date" not in appt_cols:
                batch_op.add_column(sa.Column("booking_date", sa.Date(), nullable=True))
                batch_op.create_index("ix_appointments_booking_date", ["booking_date"], unique=False)
            if "next_follow_up_date" not in appt_cols:
                batch_op.add_column(sa.Column("next_follow_up_date", sa.Date(), nullable=True))
                batch_op.create_index("ix_appointments_next_follow_up_date", ["next_follow_up_date"], unique=False)
            if "outcome_recorded_at" not in appt_cols:
                batch_op.add_column(sa.Column("outcome_recorded_at", sa.DateTime(timezone=True), nullable=True))
            if "outcome_recorded_by_id" not in appt_cols:
                batch_op.add_column(sa.Column("outcome_recorded_by_id", sa.Uuid(as_uuid=True), nullable=True))
                batch_op.create_foreign_key(
                    "fk_appointments_outcome_recorded_by_id",
                    "users",
                    ["outcome_recorded_by_id"],
                    ["id"],
                    ondelete="SET NULL",
                )

        # Backfill legacy defaults safely
        bind.execute(sa.text("UPDATE appointments SET assigned_user_id = created_by_id WHERE assigned_user_id IS NULL"))
        bind.execute(
            sa.text("UPDATE appointments SET appointment_status = 'Pending Confirmation' WHERE appointment_status = 'Booked'")
        )
        bind.execute(
            sa.text("UPDATE appointments SET next_follow_up_date = appointment_date WHERE next_follow_up_date IS NULL AND appointment_status IN ('Pending Confirmation', 'Confirmed')")
        )
        booking_date_expr = (
            "CAST(created_at AS DATE)" if bind.dialect.name == "postgresql" else "SUBSTR(created_at, 1, 10)"
        )
        bind.execute(
            sa.text(
                f"UPDATE appointments SET booking_date = {booking_date_expr} WHERE booking_date IS NULL"
            )
        )

    # 3. patient_interactions.appointment_id
    int_cols = {c["name"] for c in insp.get_columns("patient_interactions")} if "patient_interactions" in existing_tables else set()
    if int_cols and "appointment_id" not in int_cols:
        with op.batch_alter_table("patient_interactions") as batch_op:
            batch_op.add_column(sa.Column("appointment_id", sa.Uuid(as_uuid=True), nullable=True))
            batch_op.create_index("ix_patient_interactions_appointment_id", ["appointment_id"], unique=False)
            batch_op.create_foreign_key(
                "fk_patient_interactions_appointment_id",
                "appointments",
                ["appointment_id"],
                ["id"],
                ondelete="SET NULL",
            )

    # 4. appointment_history table
    if "appointment_history" not in existing_tables:
        op.create_table(
            "appointment_history",
            sa.Column("id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("appointment_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("new_appointment_id", sa.Uuid(as_uuid=True), nullable=True),
            sa.Column("event_type", sa.String(length=30), nullable=False),
            sa.Column("previous_status", sa.String(length=30), nullable=True),
            sa.Column("new_status", sa.String(length=30), nullable=False),
            sa.Column("old_appointment_date", sa.Date(), nullable=True),
            sa.Column("old_appointment_time", sa.String(length=20), nullable=True),
            sa.Column("new_appointment_date", sa.Date(), nullable=True),
            sa.Column("new_appointment_time", sa.String(length=20), nullable=True),
            sa.Column("reason", sa.Text(), nullable=True),
            sa.Column("changed_by_id", sa.Uuid(as_uuid=True), nullable=False),
            sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["appointment_id"], ["appointments.id"], ondelete="RESTRICT"),
            sa.ForeignKeyConstraint(["new_appointment_id"], ["appointments.id"], ondelete="SET NULL"),
            sa.ForeignKeyConstraint(["changed_by_id"], ["users.id"], ondelete="RESTRICT"),
            sa.PrimaryKeyConstraint("id"),
        )
        op.create_index("ix_appointment_history_appointment_id", "appointment_history", ["appointment_id"], unique=False)
        op.create_index("ix_appointment_history_event_type", "appointment_history", ["event_type"], unique=False)
        op.create_index("ix_appointment_history_changed_at", "appointment_history", ["changed_at"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    insp = sa.inspect(bind)
    existing_tables = set(insp.get_table_names())

    if "appointment_history" in existing_tables:
        op.drop_index("ix_appointment_history_changed_at", table_name="appointment_history")
        op.drop_index("ix_appointment_history_event_type", table_name="appointment_history")
        op.drop_index("ix_appointment_history_appointment_id", table_name="appointment_history")
        op.drop_table("appointment_history")

    if "patient_interactions" in existing_tables:
        int_cols = {c["name"] for c in insp.get_columns("patient_interactions")}
        if "appointment_id" in int_cols:
            int_fks = {fk["name"] for fk in insp.get_foreign_keys("patient_interactions") if fk.get("name")}
            with op.batch_alter_table("patient_interactions") as batch_op:
                if "fk_patient_interactions_appointment_id" in int_fks:
                    batch_op.drop_constraint("fk_patient_interactions_appointment_id", type_="foreignkey")
                int_idxs = {idx["name"] for idx in insp.get_indexes("patient_interactions")}
                if "ix_patient_interactions_appointment_id" in int_idxs:
                    batch_op.drop_index("ix_patient_interactions_appointment_id")
                batch_op.drop_column("appointment_id")

    if "appointments" in existing_tables:
        appt_cols = {c["name"] for c in insp.get_columns("appointments")}
        appt_fks = {fk["name"] for fk in insp.get_foreign_keys("appointments") if fk.get("name")}
        appt_idxs = {idx["name"] for idx in insp.get_indexes("appointments")}
        with op.batch_alter_table("appointments") as batch_op:
            if "outcome_recorded_by_id" in appt_cols:
                if "fk_appointments_outcome_recorded_by_id" in appt_fks:
                    batch_op.drop_constraint("fk_appointments_outcome_recorded_by_id", type_="foreignkey")
                batch_op.drop_column("outcome_recorded_by_id")
            if "outcome_recorded_at" in appt_cols:
                batch_op.drop_column("outcome_recorded_at")
            if "next_follow_up_date" in appt_cols:
                if "ix_appointments_next_follow_up_date" in appt_idxs:
                    batch_op.drop_index("ix_appointments_next_follow_up_date")
                batch_op.drop_column("next_follow_up_date")
            if "booking_date" in appt_cols:
                if "ix_appointments_booking_date" in appt_idxs:
                    batch_op.drop_index("ix_appointments_booking_date")
                batch_op.drop_column("booking_date")
            if "assigned_user_id" in appt_cols:
                if "fk_appointments_assigned_user_id" in appt_fks:
                    batch_op.drop_constraint("fk_appointments_assigned_user_id", type_="foreignkey")
                if "ix_appointments_assigned_user_id" in appt_idxs:
                    batch_op.drop_index("ix_appointments_assigned_user_id")
                batch_op.drop_column("assigned_user_id")

    if "patients" in existing_tables:
        pat_cols = {c["name"] for c in insp.get_columns("patients")}
        if "insurance_name" in pat_cols:
            with op.batch_alter_table("patients") as batch_op:
                batch_op.drop_index("ix_patients_insurance_name")
                batch_op.drop_column("insurance_name")
