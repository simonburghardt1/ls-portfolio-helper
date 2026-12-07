"""
Basket repository — owns all SQLAlchemy Session access for the Basket domain
(Basket, BasketConstituent, BasketNav, BasketRegime). Services call these functions and
never touch Session directly for this domain (AD-1).
"""
from datetime import date

from sqlalchemy import or_
from sqlalchemy.orm import Session
from sqlalchemy.dialects.postgresql import insert as pg_insert

from app.models.basket import Basket, BasketConstituent, BasketNav, BasketRegime
from app.models.ism_market import IsmProxyReturn


def create_basket(
    db: Session,
    name: str,
    user_id: int | None,
    weighting_method: str,
    constituents: list[dict],
    effective_date: date,
    basket_group: str | None = None,
    ism_industry: str | None = None,
    commit: bool = True,
) -> Basket:
    """Creates a Basket and its initial BasketConstituent weight-set in one transaction.
    commit=False leaves the commit to the caller, to create several Baskets all-or-nothing."""
    basket = Basket(
        name=name, user_id=user_id, weighting_method=weighting_method,
        basket_group=basket_group, ism_industry=ism_industry,
    )
    db.add(basket)
    db.flush()  # assigns basket.id without committing yet

    for c in constituents:
        db.add(BasketConstituent(
            basket_id=basket.id,
            ticker=c["ticker"],
            effective_date=effective_date,
            weight=c["weight"],
        ))

    if not commit:
        db.flush()
        return basket
    db.commit()
    db.refresh(basket)
    return basket


def update_basket(
    db: Session,
    basket: Basket,
    name: str,
    weighting_method: str,
    constituents: list[dict],
    effective_date: date,
) -> Basket:
    """
    Updates name/weighting_method and inserts a NEW BasketConstituent weight-set effective
    `effective_date` (AD-8: an edit never rewrites or removes a *prior, already-effective*
    weight-set, and never touches BasketNav — only a future daily job reads the new set once
    its date arrives). Any not-yet-effective set already pending for this same `effective_date`
    (e.g. a second edit made the same day, before the first one has taken effect) is replaced
    outright rather than merged — AD-8 only protects weight-sets whose date has already passed.
    """
    db.query(BasketConstituent).filter_by(basket_id=basket.id, effective_date=effective_date).delete()

    basket.name = name
    basket.weighting_method = weighting_method

    for c in constituents:
        db.add(BasketConstituent(
            basket_id=basket.id,
            ticker=c["ticker"],
            effective_date=effective_date,
            weight=c["weight"],
        ))

    db.commit()
    db.refresh(basket)
    return basket


def delete_basket(db: Session, basket: Basket) -> None:
    """Deletes a Basket and all its BasketConstituent/BasketNav rows (no ON DELETE CASCADE
    on either FK, per e5a9c3f7d1b2's migration — deleted explicitly here instead)."""
    db.query(BasketConstituent).filter_by(basket_id=basket.id).delete()
    db.query(BasketNav).filter_by(basket_id=basket.id).delete()
    db.query(IsmProxyReturn).filter_by(key=str(basket.id)).delete()
    db.delete(basket)
    db.commit()


def add_nav_row(db: Session, basket_id: int, nav_date: date, index_level: float, commit: bool = True) -> BasketNav:
    """Writes exactly one BasketNav row. AD-8: creation's day-zero row is the only synchronous writer."""
    nav = BasketNav(basket_id=basket_id, date=nav_date, index_level=index_level)
    db.add(nav)
    if not commit:
        db.flush()
        return nav
    db.commit()
    db.refresh(nav)
    return nav


def list_baskets(db: Session, user_id: int) -> list[Basket]:
    """Returns system/global Baskets (user_id IS NULL) plus the current user's own Baskets."""
    return (
        db.query(Basket)
        .filter(or_(Basket.user_id == user_id, Basket.user_id.is_(None)))
        .order_by(Basket.created_at.desc())
        .all()
    )


def list_all_baskets(db: Session) -> list[Basket]:
    """Every Basket regardless of owner — for internal batch jobs (basket_regime_daily),
    not a per-user request path like list_baskets above."""
    return db.query(Basket).all()


def list_proxies(db: Session, group: str | None = None) -> list[Basket]:
    """The ISM proxy Baskets, optionally of one group ("ism_mfg" / "ism_svc")."""
    q = db.query(Basket).filter(Basket.basket_group.is_not(None))
    if group:
        q = q.filter(Basket.basket_group == group)
    return q.order_by(Basket.name).all()


def get_basket(db: Session, basket_id: int) -> Basket | None:
    return db.get(Basket, basket_id)


def get_effective_constituents(db: Session, basket_id: int, as_of: date) -> list[BasketConstituent]:
    """The weight-set actually in effect on `as_of` — the most recent weight-set whose
    effective_date has already arrived, NOT simply the most recently created one (which,
    right after a Story 1.3 edit, is a future-dated set that shouldn't apply yet, AD-8)."""
    rows = db.query(BasketConstituent).filter_by(basket_id=basket_id).all()
    eligible = [r for r in rows if r.effective_date <= as_of]
    if not eligible:
        return []
    latest = max(r.effective_date for r in eligible)
    return [r for r in eligible if r.effective_date == latest]


def last_two_navs_by_basket(db: Session, basket_ids: list[int]) -> dict[int, list[BasketNav]]:
    """Latest two BasketNav rows per basket (most recent first) — the minimum needed for a day-over-day change."""
    if not basket_ids:
        return {}
    rows = (
        db.query(BasketNav)
        .filter(BasketNav.basket_id.in_(basket_ids))
        .order_by(BasketNav.basket_id, BasketNav.date.desc())
        .all()
    )
    by_basket: dict[int, list[BasketNav]] = {}
    for row in rows:
        bucket = by_basket.setdefault(row.basket_id, [])
        if len(bucket) < 2:
            bucket.append(row)
    return by_basket


def upsert_basket_regime(db: Session, rows: list[dict]) -> None:
    """Bulk-upserts computed BasketRegime rows (one per basket per day) — mirrors
    market_regime.py's _upsert_regime pattern. Each dict must have basket_id, date, regime,
    score01, score_bmsb, score_vol, score_breadth, score_relative_strength."""
    if not rows:
        return
    stmt = pg_insert(BasketRegime).values(rows).on_conflict_do_update(
        index_elements=["basket_id", "date"],
        set_={c: pg_insert(BasketRegime).excluded[c]
              for c in ("regime", "score01", "score_bmsb", "score_vol", "score_breadth", "score_relative_strength")}
    )
    db.execute(stmt)
    db.commit()


def latest_regime_by_basket(db: Session, basket_ids: list[int]) -> dict[int, BasketRegime]:
    """Latest persisted BasketRegime row per basket — the cheap, no-yfinance read the
    Basket overview list page uses (services/basket.py::list_baskets)."""
    if not basket_ids:
        return {}
    rows = (
        db.query(BasketRegime)
        .filter(BasketRegime.basket_id.in_(basket_ids))
        .order_by(BasketRegime.basket_id, BasketRegime.date.desc())
        .all()
    )
    latest: dict[int, BasketRegime] = {}
    for row in rows:
        if row.basket_id not in latest:
            latest[row.basket_id] = row
    return latest
