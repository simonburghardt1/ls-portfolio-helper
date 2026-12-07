"""
ATR and Distribution of Returns endpoints (Story 2.1). Router dispatches only — business
logic lives in app.services.volatility (AD-1).
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.user import User
from app.services.auth import get_optional_user
from app.services.asset_price_provider import ASSET_TYPES, ensure_asset_access
from app.services.volatility import compute_atr_series, compute_return_distribution, WINDOW_WEEKS, FREQS

router = APIRouter(prefix="/api/volatility", tags=["volatility"])


class AtrOut(BaseModel):
    dates: list[str]
    values: list[float | None]
    current: float | None
    # Bar closes (single tickers only) — the ATR in price terms
    closes: list[float | None] | None = None


class PriceSeriesOut(BaseModel):
    dates: list[str]
    values: list[float]


class DistributionOut(BaseModel):
    prices: PriceSeriesOut = PriceSeriesOut(dates=[], values=[])
    # The returns themselves (weekly: week-ending dates; daily: trading days) — the frontend histogram bins these
    returns: PriceSeriesOut = PriceSeriesOut(dates=[], values=[])


@router.get("/atr", response_model=AtrOut)
def get_atr(
    asset_type: str,
    asset_id: str,
    freq: str = "weekly",
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_user),
):
    if asset_type not in ASSET_TYPES:
        raise HTTPException(status_code=400, detail=f"asset_type must be one of {ASSET_TYPES}")
    if freq not in FREQS:
        raise HTTPException(status_code=400, detail=f"freq must be one of {list(FREQS)}")
    ensure_asset_access(db, asset_type, asset_id, current_user)
    return compute_atr_series(db, asset_type, asset_id, freq)


@router.get("/distribution", response_model=DistributionOut)
def get_distribution(
    asset_type: str,
    asset_id: str,
    window: str = "1y",
    freq: str = "weekly",
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_user),
):
    if asset_type not in ASSET_TYPES:
        raise HTTPException(status_code=400, detail=f"asset_type must be one of {ASSET_TYPES}")
    if window not in WINDOW_WEEKS:
        raise HTTPException(status_code=400, detail=f"window must be one of {list(WINDOW_WEEKS)}")
    if freq not in FREQS:
        raise HTTPException(status_code=400, detail=f"freq must be one of {list(FREQS)}")
    ensure_asset_access(db, asset_type, asset_id, current_user)
    return compute_return_distribution(db, asset_type, asset_id, window, freq)
