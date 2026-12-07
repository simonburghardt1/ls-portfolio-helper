"""ISM vs Market (app.services.ism_market). Reading is public and only touches the database;
the refresh needs an admin (main.py's ADMIN_WRITES)."""
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.services.ism_market import COMPONENTS, KINDS, ism_vs_market
from app.services.ism_returns import refresh_in_background

router = APIRouter(prefix="/api/ism/market", tags=["ism"])


@router.get("")
def get_ism_vs_market(kind: str, component: str = "pmi", db: Session = Depends(get_db)):
    if kind not in KINDS:
        raise HTTPException(status_code=400, detail=f"kind must be one of {list(KINDS)}")
    if component not in COMPONENTS:
        raise HTTPException(status_code=400, detail=f"component must be one of {list(COMPONENTS)}")
    return ism_vs_market(db, kind, component)


@router.post("/refresh", status_code=202)
def refresh(background_tasks: BackgroundTasks):
    """Recomputes the stored proxy returns (also runs nightly). Takes a few minutes, so it
    runs after the response."""
    background_tasks.add_task(refresh_in_background)
    return {"status": "started"}
