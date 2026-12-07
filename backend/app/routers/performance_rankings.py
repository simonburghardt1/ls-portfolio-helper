"""Performance rankings (app.services.performance_rankings).

Cross-asset and sector sets are public; the Basket set and a user's own tables need a login
and answer only for their owner."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.user import User
from app.repositories import basket as basket_repo
from app.routers.ranking_tables import owned_table
from app.services.auth import get_optional_user
from app.services.performance_rankings import (
    CROSS_ASSET, SECTORS, FREQS, MAX_PERIODS, rank_instruments, items_to_instruments,
)

router = APIRouter(prefix="/api/markets", tags=["markets"])

SETS = ("cross_asset", "sectors", "baskets")


@router.get("/rankings")
def rankings(
    set: str = "cross_asset",
    table: int | None = None,
    freq: str = "weekly",
    periods: int = 8,
    db: Session = Depends(get_db),
    user: User | None = Depends(get_optional_user),
):
    if freq not in FREQS:
        raise HTTPException(status_code=400, detail=f"freq must be one of {list(FREQS)}")
    if not 1 <= periods <= MAX_PERIODS:
        raise HTTPException(status_code=400, detail=f"periods must be 1–{MAX_PERIODS}")

    if table is not None or set == "baskets":
        if user is None:
            raise HTTPException(status_code=401, detail="Not authenticated")
        if table is not None:
            t = owned_table(db, user, table)
            if not t:
                raise HTTPException(status_code=404, detail="Table not found.")
            instruments = items_to_instruments(t.items)
        else:
            items = [{"type": "hbm", "id": "-1", "label": "High Beta Momentum"}] + [
                {"type": "basket", "id": str(b.id), "label": b.name} for b in basket_repo.list_baskets(db, user_id=user.id)
                if not b.basket_group  # ISM proxies are ranked monthly on the ISM pages
            ]
            instruments = items_to_instruments(items)
    elif set == "sectors":
        instruments = SECTORS
    elif set == "cross_asset":
        instruments = CROSS_ASSET
    else:
        raise HTTPException(status_code=400, detail=f"set must be one of {list(SETS)}")

    return rank_instruments(db, instruments, freq, periods)
