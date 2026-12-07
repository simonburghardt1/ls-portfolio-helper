"""
ISM vs Market: the 36 ISM proxy Baskets (seed) and the comparison of each industry's ISM rank
with its proxy's monthly return. The comparison reads the database only (ism_returns.py
stores the returns).

ISM month M is compared with market month M; the report for M is published early in M+1.
Both sides are ranks from 1 (best) to 18:
  - ISM: the stored score counts down within that month's growth (+) or contraction (-)
    list, so its size isn't comparable across months, but its order within a month is.
    Industries in neither list reported no change and share the average rank in between.
  - Market: the 1- or 3-month return. With fewer than 18 proxies the ranks are stretched to
    1-18, so they stay comparable with the ISM side.
  - Gap = ISM rank - market rank: positive means the market ranks the industry higher.

This is a comparison, not a forecast. Tested on 2016-2026, industry proxy returns showed no
reliable lead over the ISM ranks; track_record() measures the headline PMI part.
"""
import json
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from app.models.basket import Basket, BasketConstituent
from app.models.ism import IsmMfgIndustryRank, IsmMfgReport
from app.models.ism_services import IsmSvcIndustryRank, IsmSvcReport
from app.repositories import basket as basket_repo
from app.services.basket import _equal_weights
from app.services.ism_returns import (
    SPY, add_months, compound, constituents_basis, fetch_prices, load_returns, refresh_proxy_returns,
)

DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "ism_proxies.json"

KINDS = {
    "manufacturing": ("ism_mfg", IsmMfgReport, IsmMfgIndustryRank),
    "services": ("ism_svc", IsmSvcReport, IsmSvcIndustryRank),
}
COMPONENTS = ("pmi", "new_orders")
N_INDUSTRIES = 18

# Headline part: months from 2010, with most proxies priced
TRACK_START = pd.Period("2010-01", "M")
TRACK_WARMUP = 60    # months before the first out-of-sample estimate
MIN_PROXIES = 15
COVID = (pd.Period("2020-03", "M"), pd.Period("2020-08", "M"))


class ProxySeedError(Exception):
    """Some proxy tickers have no recent price, so nothing was created."""


def load_definitions() -> list[dict]:
    with open(DATA_FILE, encoding="utf-8") as f:
        return json.load(f)


# ── Seed ─────────────────────────────────────────────────────────────────────────

def create_missing_proxies(db: Session, definitions: list[dict]) -> list[str]:
    """Adds the defined proxies that don't exist yet (matched by group and industry) to the
    session, without committing. Existing ones are left alone, whatever they contain now:
    they are edited in the Basket editor. Tickers are stored as listed, with no crypto or
    alias lookup."""
    existing = {(b.basket_group, b.ism_industry) for b in basket_repo.list_proxies(db)}
    today = datetime.now(timezone.utc).date()
    created = []
    for d in definitions:
        if (d["group"], d["industry"]) in existing:
            continue
        tickers = [t["ticker"] for t in d["tickers"]]
        weights = _equal_weights(tickers)
        basket = basket_repo.create_basket(
            db, name=d["name"], user_id=None, weighting_method="equal",
            constituents=[{"ticker": t, "weight": weights[t]} for t in tickers],
            effective_date=today, basket_group=d["group"], ism_industry=d["industry"], commit=False,
        )
        basket_repo.add_nav_row(db, basket_id=basket.id, nav_date=today, index_level=100, commit=False)
        created.append(d["name"])
    return created


def seed_ism_proxies(db: Session) -> dict:
    """Creates the missing proxies, all or none, and stores their monthly returns. Creates
    nothing if any of their tickers has no recent price (ProxySeedError)."""
    definitions = load_definitions()
    existing = {(b.basket_group, b.ism_industry) for b in basket_repo.list_proxies(db)}
    todo = [d for d in definitions if (d["group"], d["industry"]) not in existing]
    if not todo:
        return {"created": [], "returns": None}
    db.rollback()  # no open transaction while downloading for minutes

    fetched = fetch_prices([t["ticker"] for d in todo for t in d["tickers"]])
    if fetched[1]:
        raise ProxySeedError(f"No recent price for {', '.join(fetched[1])}. Nothing was created.")
    try:
        created = create_missing_proxies(db, todo)
        db.commit()
    except Exception:
        db.rollback()
        raise

    ids = [b.id for b in basket_repo.list_proxies(db) if b.name in created]
    return {"created": created, "returns": refresh_proxy_returns(db, ids, fetched=fetched)}


# ── Ranks ────────────────────────────────────────────────────────────────────────

def rank_desc(values: dict[str, float]) -> dict[str, float]:
    """Rank 1 for the highest value; ties share their average rank."""
    return pd.Series(values, dtype=float).rank(ascending=False, method="average").to_dict()


def ism_ranks(scores: dict[str, int], industries: list[str]) -> dict[str, float]:
    """1 = top of the growth list, 18 = top of the contraction list, unmentioned in between."""
    return rank_desc({i: scores.get(i, 0) for i in industries})


def market_ranks(returns: dict[str, float], n_total: int) -> dict[str, float]:
    """Ranks by return, stretched to 1..n_total when some proxies have none."""
    n = len(returns)
    if n < 2:
        return {}
    return {k: 1 + (r - 1) * (n_total - 1) / (n - 1) for k, r in rank_desc(returns).items()}


def _list_position(scores: dict[str, int], industry: str) -> tuple[int, int] | None:
    """(position, length) in that month's growth or contraction list, as ISM orders it."""
    s = scores.get(industry, 0)
    if not s:
        return None
    same = [v for v in scores.values() if v * s > 0]
    return 1 + sum(abs(v) > abs(s) for v in same), len(same)


# ── Headline PMI ─────────────────────────────────────────────────────────────────

def track_record(pmi: pd.Series, proxies: pd.Series, spy: pd.Series) -> list[dict]:
    """How much the average proxy's 3-month return (known at the end of month M, before the
    release) told about the PMI of M, next to SPY, last month's PMI alone and 'no change'.
    Every model uses the same months; RMSE comes from an expanding window, so each estimate
    only uses earlier months. Inputs are indexed by consecutive months."""
    data = pd.DataFrame({"y": pmi, "lag": pmi.shift(1), "proxies": proxies, "spy": spy}).dropna()
    data = data[data.index >= TRACK_START].astype(float)
    out = []
    for label, d in (
        ("All months", data),
        ("Without Mar–Aug 2020", data[(data.index < COVID[0]) | (data.index > COVID[1])]),
    ):
        if len(d) <= TRACK_WARMUP + 12:
            continue
        change = d["y"] - d["lag"]

        def rmse(cols: list[str]) -> float:
            x = np.column_stack([np.ones(len(d)), d[cols].to_numpy()])
            y = d["y"].to_numpy()
            errors = []
            for i in range(TRACK_WARMUP, len(d)):
                beta = np.linalg.lstsq(x[:i], y[:i], rcond=None)[0]
                errors.append(y[i] - x[i] @ beta)
            return float(np.sqrt(np.mean(np.square(errors))))

        out.append({
            "label": label,
            "months": len(d),
            "tested": len(d) - TRACK_WARMUP,
            "rows": [
                {"model": "Proxies", "corr": float(d["proxies"].corr(change)), "rmse": rmse(["lag", "proxies"])},
                {"model": "SPY", "corr": float(d["spy"].corr(change)), "rmse": rmse(["lag", "spy"])},
                {"model": "Last PMI only", "corr": None, "rmse": rmse(["lag"])},
                {"model": "No change", "corr": None,
                 "rmse": float(np.sqrt(np.mean(np.square(change.to_numpy()[TRACK_WARMUP:]))))},
            ],
        })
    return out


def _headline(db: Session, report_model, proxy_rows: list[dict], spy_rows: dict) -> dict:
    """Headline PMI, the average proxy 3-month return (finished months only) and the record."""
    reports = (
        db.query(report_model.date, report_model.pmi)
        .filter(report_model.pmi.is_not(None)).order_by(report_model.date).all()
    )
    final = [{m: r for m, r in rows.items() if r.final} for rows in proxy_rows]
    final_spy = {m: r for m, r in spy_rows.items() if r.final}
    months = sorted({m for rows in final for m in rows})
    if not reports or not months:
        return {"dates": [], "pmi": [], "proxies": [], "track": []}

    first = min(date(2010, 1, 1), months[0])
    last = max(months[-1], reports[-1].date)
    index = pd.period_range(first, last, freq="M")  # consecutive, so shift(1) is the previous month
    pmi_by_month = {r.date: float(r.pmi) for r in reports}
    pmi, proxies, spy = [], [], []
    for p in index:
        m = p.to_timestamp().date()
        values = [v for rows in final if (v := compound(rows, m, 3)) is not None]
        pmi.append(pmi_by_month.get(m))
        proxies.append(float(np.mean(values)) if len(values) >= MIN_PROXIES else None)
        spy.append(compound(final_spy, m, 3))

    def series(values):
        return pd.Series(values, index=index, dtype=float)

    shown = [i for i, p in enumerate(index) if p >= TRACK_START]
    return {
        "dates": [index[i].to_timestamp().strftime("%Y-%m-%d") for i in shown],
        "pmi": [pmi[i] for i in shown],
        "proxies": [proxies[i] for i in shown],
        "track": track_record(series(pmi), series(proxies), series(spy)),
    }


# ── View ─────────────────────────────────────────────────────────────────────────

def _proxy_tickers(db: Session, baskets: list[Basket]) -> dict[int, list[str]]:
    """Current constituents of the Baskets, read in one query."""
    today = datetime.now(timezone.utc).date()
    sets: dict[int, dict[date, list[str]]] = {b.id: {} for b in baskets}
    rows = db.query(BasketConstituent).filter(
        BasketConstituent.basket_id.in_(list(sets)), BasketConstituent.effective_date <= today,
    )
    for c in rows:
        sets[c.basket_id].setdefault(c.effective_date, []).append(c.ticker)
    return {i: by_date[max(by_date)] if by_date else [] for i, by_date in sets.items()}


def ism_vs_market(db: Session, kind: str, component: str) -> dict:
    group, report_model, rank_model = KINDS[kind]
    definitions = [d for d in load_definitions() if d["group"] == group]
    industries = sorted(d["industry"] for d in definitions)
    fit = {d["industry"]: d["fit"] for d in definitions}

    baskets = {b.ism_industry: b for b in basket_repo.list_proxies(db, group)}
    tickers = _proxy_tickers(db, list(baskets.values()))
    basis = {str(b.id): constituents_basis(tickers[b.id]) for b in baskets.values()}
    basis[SPY] = constituents_basis([SPY])
    stored = load_returns(db, basis)
    returns = {ind: stored[str(b.id)] for ind, b in baskets.items() if str(b.id) in stored}

    known = set(industries)  # leaves out stray names such as "Plastic & Related Products"
    scores: dict[date, dict[str, int]] = {}
    for r in db.query(rank_model).filter(rank_model.component == component):
        if r.industry in known and r.score:
            scores.setdefault(r.date, {})[r.industry] = r.score

    market_months = {m for rows in returns.values() for m in rows}
    live = {m for rows in returns.values() for m, r in rows.items() if not r.final}
    first = min(scores, default=None)
    months = sorted(set(scores) | {m for m in market_months if first and m >= first})

    out = []
    for m in months:
        month_scores = scores.get(m)
        ism = ism_ranks(month_scores, industries) if month_scores else {}
        tied = {r for r in ism.values() if list(ism.values()).count(r) > 1}
        by_horizon = {}
        for horizon in (1, 3):
            rets = {
                ind: v for ind, rows in returns.items()
                if ind in known and (v := compound(rows, m, horizon)) is not None
            }
            by_horizon[horizon] = (rets, market_ranks(rets, N_INDUSTRIES))

        rows = {}
        for ind in industries:
            row: dict = {"ism_rank": ism.get(ind), "ism_tied": ism.get(ind) in tied}
            if month_scores:
                s = month_scores.get(ind, 0)
                row["ism_dir"] = 1 if s > 0 else -1 if s < 0 else 0
                row["ism_pos"] = _list_position(month_scores, ind)
            for horizon, (rets, ranks) in by_horizon.items():
                rank = ranks.get(ind)
                ret = rets.get(ind)
                row[f"ret{horizon}"] = None if ret is None else round(ret, 5)
                row[f"rank{horizon}"] = None if rank is None else round(rank, 2)
                row[f"gap{horizon}"] = round(ism[ind] - rank, 2) if ism and rank is not None else None
            rows[ind] = row
        out.append({
            "month": m.isoformat(),
            "has_ism": bool(month_scores),
            "live": m in live,
            "n1": len(by_horizon[1][0]),
            "n3": len(by_horizon[3][0]),
            "rows": rows,
        })

    return {
        "kind": kind,
        "component": component,
        "industries": [
            {
                "industry": ind,
                "fit": fit[ind],
                "basket_id": baskets[ind].id if ind in baskets else None,
                "holdings": len(tickers[baskets[ind].id]) if ind in baskets else 0,
                "has_returns": bool(returns.get(ind)),
            }
            for ind in industries
        ],
        "months": out,
        "headline": _headline(db, report_model, list(returns.values()), stored.get(SPY, {})),
    }
