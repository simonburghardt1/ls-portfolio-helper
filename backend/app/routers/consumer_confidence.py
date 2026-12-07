"""
Consumer Confidence API.

GET  /api/consumer-confidence/series   – all three series from cache
POST /api/consumer-confidence/refresh  – FRED + UoM scrape (Indicator Refresh)
GET  /api/consumer-confidence/status   – cache summary
"""

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.macro_cache import MacroCache
from app.services.fred import FredClient
from app.services.macro_cache import get_series
from app.services.uom_scraper import scrape_and_upsert
from app.core.config import settings

router = APIRouter(prefix="/api/consumer-confidence", tags=["consumer-confidence"])
log = logging.getLogger(__name__)
fred = FredClient(api_key=settings.FRED_API_KEY)

# ── Series metadata ────────────────────────────────────────────────────────────

SERIES_META = {
    "UMCSENT":   {"label": "Consumer Sentiment",    "color": "#3b82f6", "source": "fred"},
    "UMICH_ICC": {"label": "Current Conditions",    "color": "#10b981", "source": "manual"},
    "UMICH_ICE": {"label": "Consumer Expectations", "color": "#f59e0b", "source": "manual"},
}



# ── Endpoints ──────────────────────────────────────────────────────────────────

@router.get("/series")
async def get_all_series(db: Session = Depends(get_db)):
    """Returns all available series. UMCSENT fetched from FRED; ICC/ICE from manual cache."""
    result = {}

    # UMCSENT from FRED (uses MacroCache with 24h TTL)
    try:
        data = await get_series(db, fred, "UMCSENT")
        result["UMCSENT"] = {
            "dates":  data["dates"],
            "values": data["values"],
            **SERIES_META["UMCSENT"],
        }
    except Exception as exc:
        log.warning("Failed to fetch UMCSENT from FRED: %s", exc)

    # ICC and ICE from manual cache
    for series_id in ("UMICH_ICC", "UMICH_ICE"):
        row = db.get(MacroCache, series_id)
        if row and row.dates:
            result[series_id] = {
                "dates":  row.dates,
                "values": row.values,
                **SERIES_META[series_id],
            }

    return {"series": result}


@router.post("/refresh")
async def refresh_all(db: Session = Depends(get_db)):
    """
    Full refresh for all Consumer Confidence series:
      1. Force re-fetch UMCSENT history from FRED (clears cache).
      2. Scrape UoM website for the latest month's final values and merge them
         into the FRED history (covers months where FRED lags behind UoM releases).
      3. Update ICC and ICE from the same UoM scrape.
    """
    # Step 1: clear and re-fetch UMCSENT from FRED
    row = db.get(MacroCache, "UMCSENT")
    if row:
        db.delete(row)
        db.commit()
    fred_error = None
    try:
        await get_series(db, fred, "UMCSENT")
    except Exception as exc:
        fred_error = str(exc)
        log.warning("FRED fetch failed for UMCSENT: %s", exc)

    # Step 2 & 3: scrape UoM for the latest values and merge into all three series
    scrape_result = None
    scrape_error  = None
    try:
        scrape_result = await scrape_and_upsert(db)
    except Exception as exc:
        scrape_error = str(exc)
        log.warning("UoM scrape failed: %s", exc)

    # Build response
    result = {}
    for series_id, meta in SERIES_META.items():
        row2 = db.get(MacroCache, series_id)
        if row2 and row2.dates:
            result[series_id] = {
                "label":        meta["label"],
                "count":        len(row2.dates),
                "latest_date":  row2.dates[-1],
                "latest_value": row2.values[-1],
            }
        else:
            result[series_id] = {"label": meta["label"], "count": 0}

    response = {"refreshed": result}
    if fred_error:
        response["fred_warning"]   = fred_error
    if scrape_error:
        response["scrape_warning"] = scrape_error
    if scrape_result:
        response["scrape_period"]  = scrape_result.get("period")
    return response


@router.get("/status")
def get_status(db: Session = Depends(get_db)):
    out = {}
    for series_id, meta in SERIES_META.items():
        row = db.get(MacroCache, series_id)
        if row and row.dates:
            out[series_id] = {
                "label":    meta["label"],
                "count":    len(row.dates),
                "earliest": row.dates[0],
                "latest":   row.dates[-1],
                "fetched_at": row.fetched_at.isoformat(),
            }
        else:
            out[series_id] = {"label": meta["label"], "count": 0}
    return out
