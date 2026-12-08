"""
Employment Report (US, monthly, BLS via FRED).

GET /api/employment/series – the headline numbers (payrolls, unemployment rate, Sahm rule,
                              average hourly earnings, participation) and the payroll sectors
                              as a tree, each with month-on-month and year-on-year changes.

Changes are matched by calendar month, not by row: the household survey (unemployment rate,
participation, Sahm rule) has no October 2025 (US government shutdown), and that month is left
out rather than invented.
"""

import logging

from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.core.config import settings
from app.db.session import get_db
from app.services.fred import FredClient
from app.services.macro_cache import get_series

router = APIRouter(prefix="/api/employment", tags=["employment"])
log = logging.getLogger(__name__)
fred = FredClient(api_key=settings.FRED_API_KEY)

HEADLINE = {
    "PAYEMS":        "Nonfarm payrolls",
    "UNRATE":        "Unemployment rate",
    "SAHMREALTIME":  "Sahm rule",
    "CES0500000003": "Average hourly earnings",
    "CIVPART":       "Participation rate",
}

# Payroll employment by sector (thousands), as a tree: id, label, parent. The leaves of each
# branch add up to it (Private = goods-producing + private service-providing).
SECTORS = [
    ("PAYEMS",        "Total nonfarm",                 None),
    ("USPRIV",        "Private",                       "PAYEMS"),
    ("USGOOD",        "Goods-producing",               "USPRIV"),
    ("USMINE",        "Mining & logging",              "USGOOD"),
    ("USCONS",        "Construction",                  "USGOOD"),
    ("MANEMP",        "Manufacturing",                 "USGOOD"),
    ("CES0800000001", "Service-providing (private)",   "USPRIV"),
    ("USTPU",         "Trade, transportation & utilities", "CES0800000001"),
    ("USINFO",        "Information",                   "CES0800000001"),
    ("USFIRE",        "Financial activities",          "CES0800000001"),
    ("USPBS",         "Professional & business services", "CES0800000001"),
    ("USEHS",         "Education & health",            "CES0800000001"),
    ("USLAH",         "Leisure & hospitality",         "CES0800000001"),
    ("USSERV",        "Other services",                "CES0800000001"),
    ("USGOVT",        "Government",                    "PAYEMS"),
]

ALL_EMPLOYMENT_SERIES_IDS = list(dict.fromkeys([*HEADLINE, *(sid for sid, _, _ in SECTORS)]))


def _shift_month(date: str, months: int) -> str:
    y, m = int(date[:4]), int(date[5:7])
    k = y * 12 + (m - 1) + months
    return f"{k // 12:04d}-{k % 12 + 1:02d}-01"


def _changes(dates: list[str], values: list[float | None]) -> dict:
    """Month-on-month change (absolute and %) and year-on-year % change, by calendar month."""
    by_date = {d[:10]: v for d, v in zip(dates, values)}
    mom, mom_pct, yoy = [], [], []
    for d, v in zip(dates, values):
        prev, year_ago = by_date.get(_shift_month(d, -1)), by_date.get(_shift_month(d, -12))
        ok_prev = v is not None and prev is not None
        mom.append(round(v - prev, 4) if ok_prev else None)
        mom_pct.append(round((v - prev) / prev * 100, 4) if ok_prev and prev else None)
        yoy.append(round((v - year_ago) / year_ago * 100, 4) if v is not None and year_ago else None)
    return {"mom": mom, "mom_pct": mom_pct, "yoy": yoy}


@router.get("/series")
async def get_employment_series(db: Session = Depends(get_db)):
    data: dict[str, dict] = {}
    for sid in ALL_EMPLOYMENT_SERIES_IDS:
        try:
            data[sid] = await get_series(db, fred, sid)
        except Exception as exc:
            log.warning("employment: failed to fetch %s: %s", sid, exc)

    def entry(sid: str) -> dict:
        d = data[sid]
        return {"dates": d["dates"], "values": d["values"], **_changes(d["dates"], d["values"])}

    headline = {sid: {"label": label, **entry(sid)} for sid, label in HEADLINE.items() if sid in data}
    sectors = [
        {"id": sid, "label": label, "parent": parent, **entry(sid)}
        for sid, label, parent in SECTORS if sid in data
    ]
    return {"headline": headline, "sectors": sectors}
