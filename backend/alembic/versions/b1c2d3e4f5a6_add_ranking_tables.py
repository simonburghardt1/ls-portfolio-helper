"""ranking_tables: users' own Performance Rankings tables

Revision ID: b1c2d3e4f5a6
Revises: a7b8c9d0e1f2
Create Date: 2026-11-25
"""
from alembic import op
import sqlalchemy as sa

revision = "b1c2d3e4f5a6"
down_revision = "a7b8c9d0e1f2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ranking_tables",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("name", sa.String(120), nullable=False),
        sa.Column("items", sa.JSON(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("user_id", "name", name="uq_ranking_tables_user_name"),
    )
    op.create_index("ix_ranking_tables_id", "ranking_tables", ["id"])
    op.create_index("ix_ranking_tables_user_id", "ranking_tables", ["user_id"])


def downgrade() -> None:
    op.drop_index("ix_ranking_tables_user_id", table_name="ranking_tables")
    op.drop_index("ix_ranking_tables_id", table_name="ranking_tables")
    op.drop_table("ranking_tables")
