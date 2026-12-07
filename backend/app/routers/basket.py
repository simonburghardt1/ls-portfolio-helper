"""
Basket CRUD endpoints (FR-1, FR-2). Router dispatches only — business logic lives
in app.services.basket, persistence in app.repositories.basket (AD-1).
"""
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.basket import BasketRegime
from app.models.user import User
from app.services.auth import get_admin_user, get_current_user
from app.services.basket import BasketValidationError, SystemBasketForbidden, TickerAmbiguousError
from app.services import basket as basket_service
from app.services import basket_regime as basket_regime_service
from app.services import ism_market as ism_market_service
from app.services import ism_returns as ism_returns_service

router = APIRouter(prefix="/api/baskets", tags=["baskets"])


# ── Schemas ────────────────────────────────────────────────────────────────────

class BasketCreate(BaseModel):
    name: str
    tickers: list[str]
    # 5-20 count and duplicate checks are enforced by services.basket.create_basket
    # (BasketValidationError -> typed 400, AD-12) rather than a Pydantic Field bound
    # here — a Field violation would short-circuit to FastAPI's automatic 422 before
    # reaching that check, which AC #3 disallows.
    weighting_method: Literal["equal", "market_cap"]
    disambiguations: dict[str, str] = {}


class BasketOut(BaseModel):
    id: int
    name: str
    user_id: int | None
    weighting_method: str
    basket_group: str | None = None  # ISM proxies: "ism_mfg" | "ism_svc"
    created_at: datetime
    ytd_change_pct: float | None
    nav_change_pct: float | None
    tickers: list[str]
    cagr: float | None = None
    beta_vs_spy: float | None = None
    num_holdings: int | None = None
    regime_score: float | None = None
    regime_label: str | None = None
    # ISM proxies in the list: stored monthly returns (equal weight, rebalanced monthly)
    ret_1m: float | None = None
    ret_3m: float | None = None


class HoldingOut(BaseModel):
    ticker: str
    weight: float
    prices: list[float]


class BasketSeriesOut(BaseModel):
    kind: Literal["reconstructed", "index"] = "reconstructed"  # "index": a stored NAV to rebase as is (HBM)
    dates: list[str]
    index_level: list[float]
    holdings: list[HoldingOut]


class BasketCompareOut(BaseModel):
    ticker: str
    dates: list[str]
    prices: list[float]


class RegimeComponentsOut(BaseModel):
    bmsb: list[float | None]
    vol: list[float | None]
    breadth: list[float | None]
    relative_strength: list[float | None]


class BasketRegimeOut(BaseModel):
    dates: list[str]
    score01: list[float | None]
    components: RegimeComponentsOut
    breadth_pct: list[float | None]
    basket_vix: float | None
    realized_vol_last: float | None
    iv_rv_ratio: float | None
    prices: list[float | None]
    ema21: list[float | None]
    sma20: list[float | None]


# ── Endpoints ──────────────────────────────────────────────────────────────────

@router.get("", response_model=list[BasketOut])
def list_baskets(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return basket_service.list_baskets(db, user_id=current_user.id)


@router.get("/options")
def list_basket_options(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Light list for Basket dropdowns (id, name, user_id, basket_group). Declared before
    /{basket_id} so "options" is never parsed as a basket_id."""
    return basket_service.list_basket_options(db, user_id=current_user.id)


@router.get("/regime/status")
def basket_regime_status(db: Session = Depends(get_db)):
    """Latest date, earliest date, and row count across all Baskets' persisted regime rows
    (basket_regime_daily) — for the admin/indicators page, mirrors
    routers/market.py::market_regime_status. Declared before /{basket_id} so "regime" is
    never parsed as a basket_id."""
    count = db.query(func.count()).select_from(BasketRegime).scalar() or 0
    latest = db.query(func.max(BasketRegime.date)).scalar()
    earliest = db.query(func.min(BasketRegime.date)).scalar()
    return {
        "count": count,
        "latest_date": latest.isoformat() if latest else None,
        "earliest_date": earliest.isoformat() if earliest else None,
        "interval": "daily",
    }


@router.post("/regime/refresh")
def basket_regime_refresh(db: Session = Depends(get_db), _admin: User = Depends(get_admin_user)):
    """Manual trigger for the basket_regime_daily job (also runs nightly via scheduler.py) —
    mirrors routers/market.py::market_regime_refresh."""
    try:
        updated = basket_regime_service.compute_and_persist_all_basket_regimes(db)
        return {"status": "ok", "updated": updated}
    except Exception as e:
        raise HTTPException(status_code=500, detail=repr(e))


@router.post("/ism-proxies/seed")
def seed_ism_proxies(db: Session = Depends(get_db), _admin: User = Depends(get_admin_user)):
    """Creates the ISM proxy Baskets that don't exist yet; never changes existing ones."""
    try:
        return ism_market_service.seed_ism_proxies(db)
    except ism_market_service.ProxySeedError as e:
        raise HTTPException(status_code=503, detail=str(e))


@router.get("/{basket_id}", response_model=BasketOut)
def get_basket(
    basket_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    detail = basket_service.get_basket_detail(db, basket_id, user_id=current_user.id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Basket not found.")
    return detail


@router.get("/{basket_id}/series", response_model=BasketSeriesOut)
def get_basket_series(
    basket_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    series = basket_service.get_basket_series(db, basket_id, user_id=current_user.id)
    if series is None:
        raise HTTPException(status_code=404, detail="Basket not found.")
    return series


@router.get("/{basket_id}/compare", response_model=BasketCompareOut)
def get_basket_compare(
    basket_id: int,
    ticker: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        compare = basket_service.get_basket_compare(db, basket_id, user_id=current_user.id, ticker=ticker)
    except BasketValidationError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if compare is None:
        raise HTTPException(status_code=404, detail="Basket not found.")
    return compare


@router.get("/{basket_id}/regime", response_model=BasketRegimeOut)
def get_basket_regime(
    basket_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    regime = basket_regime_service.compute_basket_regime(db, basket_id, user_id=current_user.id)
    if regime is None:
        raise HTTPException(status_code=404, detail="Basket not found.")
    return regime


@router.post("", response_model=BasketOut, status_code=201)
def create_basket(
    payload: BasketCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    tickers = [t.strip().upper() for t in payload.tickers]
    try:
        basket = basket_service.create_basket(
            db,
            name=payload.name,
            user_id=current_user.id,
            tickers=tickers,
            weighting_method=payload.weighting_method,
            disambiguations=payload.disambiguations,
        )
    except TickerAmbiguousError as e:
        raise HTTPException(status_code=409, detail={"ambiguous": e.ambiguous})
    except BasketValidationError as e:
        raise HTTPException(status_code=400, detail=str(e))

    # Score now rather than at the nightly job, so the overview card isn't missing its regime
    background_tasks.add_task(basket_regime_service.persist_basket_regime_in_background, basket.id)
    return basket_service.get_basket_detail(db, basket.id, user_id=current_user.id)


@router.put("/{basket_id}", response_model=BasketOut)
def update_basket(
    basket_id: int,
    payload: BasketCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Edits a Basket's name/tickers/weighting, effective immediately — it never touches
    BasketNav or rewrites an already-effective weight-set (see services.basket.update_basket).
    """
    tickers = [t.strip().upper() for t in payload.tickers]
    try:
        basket = basket_service.update_basket(
            db,
            basket_id=basket_id,
            user_id=current_user.id,
            name=payload.name,
            tickers=tickers,
            weighting_method=payload.weighting_method,
            disambiguations=payload.disambiguations,
            is_admin=current_user.is_admin,
        )
    except SystemBasketForbidden as e:
        raise HTTPException(status_code=403, detail=str(e))
    except TickerAmbiguousError as e:
        raise HTTPException(status_code=409, detail={"ambiguous": e.ambiguous})
    except BasketValidationError as e:
        raise HTTPException(status_code=400, detail=str(e))

    if basket is None:
        raise HTTPException(status_code=404, detail="Basket not found.")

    if basket.basket_group:
        # ISM proxy: its stored monthly returns belong to the old constituents now
        background_tasks.add_task(ism_returns_service.refresh_in_background, [basket_id])
    else:
        # New constituents → today's persisted score is stale; re-score now, not at the nightly job
        background_tasks.add_task(basket_regime_service.persist_basket_regime_in_background, basket_id)
    detail =basket_service.get_basket_detail(db, basket_id, user_id=current_user.id)
    return detail


@router.delete("/{basket_id}", status_code=204)
def delete_basket(
    basket_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    try:
        deleted = basket_service.delete_basket(
            db, basket_id, user_id=current_user.id, is_admin=current_user.is_admin
        )
    except SystemBasketForbidden as e:
        raise HTTPException(status_code=403, detail=str(e))
    if not deleted:
        raise HTTPException(status_code=404, detail="Basket not found.")
