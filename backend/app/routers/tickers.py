"""Ticker lookup (app.services.ticker_info): what a typed ticker loads — public."""
import re

from fastapi import APIRouter, HTTPException

from app.services.ticker_info import describe

router = APIRouter(prefix="/api/tickers", tags=["tickers"])

# Tickers plus typed index names ("S&P 500")
TICKER_RE = re.compile(r"^[A-Za-z0-9.\-=^&\s]{1,24}$")


@router.get("/describe")
def describe_ticker(t: str):
    if not TICKER_RE.match(t) or not t.strip():
        raise HTTPException(status_code=400, detail="Invalid ticker")
    return describe(t)
