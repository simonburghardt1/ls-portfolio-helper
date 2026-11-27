"""
CRUD for a user's own Performance Rankings tables (named lists of tickers and Baskets).
Every table belongs to one user; another user's id answers 404 like a missing one.
"""
import re
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.ranking_table import RankingTable
from app.models.user import User
from app.repositories import basket as basket_repo
from app.services.auth import get_current_user
from app.services.asset_price_provider import ensure_asset_access

router = APIRouter(prefix="/api/ranking-tables", tags=["ranking-tables"])

TICKER_RE = re.compile(r"^[A-Za-z0-9.\-=^]{1,15}$")
MAX_ITEMS = 20


class Item(BaseModel):
    type: str  # "stock" | "basket" | "hbm"
    id: str
    label: str | None = None


class TableIn(BaseModel):
    name: str
    items: list[Item]


class TableOut(BaseModel):
    id: int
    name: str
    items: list[Item]
    updated_at: datetime

    model_config = {"from_attributes": True}


def owned_table(db: Session, user: User, table_id: int) -> RankingTable | None:
    t = db.get(RankingTable, table_id)
    return t if t is not None and t.user_id == user.id else None


def _clean_items(db: Session, user: User, items: list[Item]) -> list[dict]:
    if not 1 <= len(items) <= MAX_ITEMS:
        raise HTTPException(status_code=400, detail=f"A table needs 1–{MAX_ITEMS} entries.")
    out, seen = [], set()
    for it in items:
        if it.type == "stock":
            t = it.id.strip().upper()
            if not TICKER_RE.match(t):
                raise HTTPException(status_code=400, detail=f"Invalid ticker: {it.id}")
            entry = {"type": "stock", "id": t, "label": t}
        elif it.type == "basket":
            ensure_asset_access(db, "basket", it.id, user)
            basket = basket_repo.get_basket(db, int(it.id))
            entry = {"type": "basket", "id": str(basket.id), "label": basket.name}
        elif it.type == "hbm":
            entry = {"type": "hbm", "id": "-1", "label": it.label or "High Beta Momentum"}
        else:
            raise HTTPException(status_code=400, detail=f"Unknown entry type: {it.type}")
        key = (entry["type"], entry["id"])
        if key not in seen:
            seen.add(key)
            out.append(entry)
    return out


def _check_name(db: Session, user: User, name: str, exclude_id: int | None = None) -> str:
    name = name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Name required.")
    q = db.query(RankingTable).filter_by(user_id=user.id, name=name)
    if exclude_id is not None:
        q = q.filter(RankingTable.id != exclude_id)
    if q.first():
        raise HTTPException(status_code=409, detail=f"A table named '{name}' already exists.")
    return name


@router.get("", response_model=list[TableOut])
def list_tables(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return db.query(RankingTable).filter(RankingTable.user_id == user.id).order_by(RankingTable.name).all()


@router.post("", response_model=TableOut, status_code=201)
def create_table(payload: TableIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    name = _check_name(db, user, payload.name)
    table = RankingTable(user_id=user.id, name=name, items=_clean_items(db, user, payload.items))
    db.add(table)
    db.commit()
    db.refresh(table)
    return table


@router.put("/{table_id}", response_model=TableOut)
def update_table(table_id: int, payload: TableIn, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    table = owned_table(db, user, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found.")
    table.name = _check_name(db, user, payload.name, exclude_id=table.id)
    table.items = _clean_items(db, user, payload.items)
    db.commit()
    db.refresh(table)
    return table


@router.delete("/{table_id}", status_code=204)
def delete_table(table_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    table = owned_table(db, user, table_id)
    if not table:
        raise HTTPException(status_code=404, detail="Table not found.")
    db.delete(table)
    db.commit()
