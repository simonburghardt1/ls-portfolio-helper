from datetime import datetime, timezone, timedelta
from sqlalchemy.orm import Session
from app.models.macro_cache import MacroCache
from app.services.fred import FredClient

CACHE_TTL_HOURS = 24
FULL_HISTORY_START = "1900-01-01"


async def get_series(db: Session, fred_client: FredClient, series_id: str, ttl_hours: int = CACHE_TTL_HOURS) -> dict:
    """
    Return full date/value arrays for a FRED series.
    Serves from DB cache if fresh (< ttl_hours), otherwise fetches from FRED and updates cache.
    Pass ttl_hours=24*32 for monthly series that rarely change.
    """
    cached: MacroCache | None = db.get(MacroCache, series_id)

    if cached:
        age = datetime.now(timezone.utc) - cached.fetched_at.replace(tzinfo=timezone.utc)
        if age < timedelta(hours=ttl_hours):
            return {"dates": cached.dates, "values": cached.values}

    # Cache miss or stale — fetch from FRED
    payload = await fred_client.observations(series_id, start=FULL_HISTORY_START)

    if cached:
        cached.dates = payload["dates"]
        cached.values = payload["values"]
        cached.fetched_at = datetime.now(timezone.utc)
    else:
        db.add(MacroCache(
            series_id=series_id,
            dates=payload["dates"],
            values=payload["values"],
            fetched_at=datetime.now(timezone.utc),
        ))

    db.commit()
    return payload


def fill_monthly_gaps(data: dict) -> dict:
    """A monthly series with single missing months filled in by linear interpolation, so that
    position-based changes (MoM = 1 row back, YoY = 12 rows back) compare the right months.
    FRED leaves months out entirely when they were never published — e.g. CPI for October 2025
    (US government shutdown) — and a dropped month would make every YoY for a year compare
    13 months. Only single-month gaps between two values are filled; anything else is returned
    as is. `filled` lists the interpolated dates."""
    dates, values = data["dates"], data["values"]
    out_d, out_v, filled = [], [], []
    for i, (d, v) in enumerate(zip(dates, values)):
        if i:
            prev = datetime.strptime(dates[i - 1][:10], "%Y-%m-%d")
            cur = datetime.strptime(d[:10], "%Y-%m-%d")
            months = (cur.year - prev.year) * 12 + cur.month - prev.month
            pv = values[i - 1]
            if months == 2 and prev.day == 1 and cur.day == 1 and pv is not None and v is not None:
                mid_y, mid_m = (prev.year, prev.month + 1) if prev.month < 12 else (prev.year + 1, 1)
                mid = f"{mid_y:04d}-{mid_m:02d}-01"
                out_d.append(mid); out_v.append(round((pv + v) / 2, 6)); filled.append(mid)
        out_d.append(d); out_v.append(v)
    return {**data, "dates": out_d, "values": out_v, "filled": filled}
