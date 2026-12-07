"""ISM proxy Baskets: basket.basket_group / ism_industry, ism_proxy_return

Revision ID: c2d3e4f5a6b7
Revises: b1c2d3e4f5a6
Create Date: 2026-11-30
"""
from alembic import op
import sqlalchemy as sa

revision = "c2d3e4f5a6b7"
down_revision = "b1c2d3e4f5a6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("basket", sa.Column("basket_group", sa.String(40), nullable=True))
    op.add_column("basket", sa.Column("ism_industry", sa.String(120), nullable=True))
    op.create_unique_constraint("uq_basket_group_industry", "basket", ["basket_group", "ism_industry"])
    op.create_table(
        "ism_proxy_return",
        sa.Column("key", sa.String(20), primary_key=True),
        sa.Column("month", sa.Date(), primary_key=True),
        sa.Column("ret", sa.Float(), nullable=False),
        sa.Column("n_names", sa.Integer(), nullable=False),
        sa.Column("basis", sa.String(16), nullable=False),
        sa.Column("final", sa.Boolean(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("ism_proxy_return")
    op.drop_constraint("uq_basket_group_industry", "basket", type_="unique")
    op.drop_column("basket", "ism_industry")
    op.drop_column("basket", "basket_group")
