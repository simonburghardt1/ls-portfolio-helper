from datetime import datetime, timezone
from sqlalchemy import Integer, String, DateTime, JSON, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column
from app.db.session import Base


class RankingTable(Base):
    """A user's own Performance Rankings table: a named list of tickers and Baskets."""
    __tablename__ = "ranking_tables"
    __table_args__ = (UniqueConstraint("user_id", "name", name="uq_ranking_tables_user_name"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True, index=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    # [{type: "stock"|"basket"|"hbm", id: str, label: str}, ...]
    items: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
    )
