"""
Jobless Claims (US, weekly, DOL via FRED).

GET /api/jobless-claims/series – initial claims, their 4-week average and continuing claims,
                                 each with YoY % and the latest-vs-previous week.
"""

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.services.fred import FredClient
from app.services.macro_cache import get_series

router = APIRouter(prefix="/api/jobless-claims", tags=["jobless-claims"])
log = logging.getLogger(__name__)
fred = FredClient(api_key=settings.FRED_API_KEY)

# Weekly; continuing claims trail initial claims by one week.
CLAIMS_SERIES = {
    "ICSA":   {"label": "Initial claims"},
    "IC4WSA": {"label": "Initial claims, 4-week average"},
    "CCSA":   {"label": "Continuing claims"},
}
WEEKS_PER_YEAR = 52


def _yoy(values: list[float | None]) -> list[float | None]:
    """% change vs. 52 weeks earlier (FRED's weekly claims have no gaps, so 52 rows back is a year)."""
    out: list[float | None] = [None] * min(WEEKS_PER_YEAR, len(values))
    for i in range(WEEKS_PER_YEAR, len(values)):
        cur, prev = values[i], values[i - WEEKS_PER_YEAR]
        out.append(None if cur is None or not prev else round((cur - prev) / prev * 100, 2))
    return out


def _latest(dates: list[str], values: list[float | None]) -> dict:
    """Latest and previous week, the change, and where the latest sits vs. its 52-week low."""
    pts = [(d, v) for d, v in zip(dates, values) if v is not None]
    if len(pts) < 2:
        return {}
    (prev_date, prev), (date, last) = pts[-2], pts[-1]
    low = min(v for _, v in pts[-WEEKS_PER_YEAR:])
    return {
        "date": date, "value": last,
        "prev_date": prev_date, "prev": prev,
        "change": last - prev,
        "change_pct": round((last - prev) / prev * 100, 2) if prev else None,
        "low_52w": low,
        "vs_low_pct": round((last - low) / low * 100, 2) if low else None,
    }


@router.get("/series")
async def get_claims_series(db: Session = Depends(get_db)):
    result: dict = {}
    for sid, meta in CLAIMS_SERIES.items():
        try:
            data = await get_series(db, fred, sid)
        except Exception as exc:
            log.warning("jobless claims: failed to fetch %s: %s", sid, exc)
            continue
        result[sid] = {
            **meta,
            "dates": data["dates"],
            "values": data["values"],
            "yoy": _yoy(data["values"]),
            "latest": _latest(data["dates"], data["values"]),
        }
    return {"series": result}
