from datetime import date
from sqlalchemy import Boolean, Date, Float, Integer, String
from sqlalchemy.orm import Mapped, mapped_column
from app.db.session import Base


class IsmProxyReturn(Base):
    """Stored monthly return of an ISM proxy Basket (equal weight, rebalanced monthly) or of SPY."""
    __tablename__ = "ism_proxy_return"

    key:     Mapped[str]   = mapped_column(String(20), primary_key=True)  # basket id as text, or "SPY"
    month:   Mapped[date]  = mapped_column(Date, primary_key=True)        # first day of the month
    ret:     Mapped[float] = mapped_column(Float, nullable=False)
    n_names: Mapped[int]   = mapped_column(Integer, nullable=False)       # constituents priced that month
    # Fingerprint of the constituents the return was computed from: rows of an older list are not shown
    basis:   Mapped[str]   = mapped_column(String(16), nullable=False)
    # True only when computed after the month had ended; a month the app slept through stays live
    final:   Mapped[bool]  = mapped_column(Boolean, nullable=False)
