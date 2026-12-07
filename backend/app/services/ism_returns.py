"""
Stored monthly returns of the ISM proxy Baskets and SPY (table ism_proxy_return).

A proxy's month is the plain average of the returns of its current constituents that have
prices that month, i.e. equal weight, rebalanced monthly. The Basket detail page shows a
buy-and-hold index instead, whose weights drift and whose history starts at the youngest
holding. Pages only read this table; Yahoo is contacted by refresh_proxy_returns alone.

A refresh never replaces good history with a thinner one. Every constituent needs a recent
price, otherwise the Basket keeps its rows: a throttled or delisted ticker can come back
empty, or as a fragment of its history. Rows carry a fingerprint of the constituent list, so
returns of an older list are never shown for an edited Basket.
"""
import hashlib
import logging
import threading
import time
from collections import defaultdict
from datetime import date, datetime, timezone

import pandas as pd
import yfinance as yf
from sqlalchemy.orm import Session

from app.models.ism_market import IsmProxyReturn
from app.repositories import basket as basket_repo

log = logging.getLogger(__name__)

SPY = "SPY"
HISTORY_START = "2009-06-01"  # 3-month returns from 2010 need a few months before
MIN_NAMES = 3                 # constituents a month needs to count
MAX_PRICE_AGE_DAYS = 5        # behind SPY's last price: no longer a recent price

_refresh_lock = threading.Lock()


def constituents_basis(tickers: list[str]) -> str:
    """Fingerprint of a constituent list, independent of its order."""
    return hashlib.sha256(",".join(sorted(tickers)).encode()).hexdigest()[:16]


# ── Prices ───────────────────────────────────────────────────────────────────────

def _download(ticker: str) -> pd.Series:
    """One ticker's adjusted daily closes, strictly as the stock (no crypto or alias lookup).
    Ticker.history rather than yf.download, which shares state between concurrent callers."""
    try:
        df = yf.Ticker(ticker).history(start=HISTORY_START, interval="1d", auto_adjust=True)
    except Exception as e:
        log.warning("ISM proxies: download failed for %s: %s", ticker, e)
        return pd.Series(dtype=float)
    if df is None or df.empty:
        return pd.Series(dtype=float)
    s = df["Close"].dropna().astype(float)
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize()
    return s[~s.index.duplicated(keep="last")]


def _is_recent(s: pd.Series, last: pd.Timestamp) -> bool:
    return not s.empty and (last - s.index[-1]).days <= MAX_PRICE_AGE_DAYS


def fetch_prices(tickers: list[str]) -> tuple[dict[str, pd.Series], list[str]]:
    """Adjusted daily closes of the tickers and SPY, one at a time and with one retry.
    Returns ({ticker: closes}, [tickers without a recent price])."""
    wanted = [SPY] + sorted(set(tickers) - {SPY})
    prices: dict[str, pd.Series] = {}
    for t in wanted:
        prices[t] = _download(t)
        time.sleep(0.1)
    if prices[SPY].empty:
        time.sleep(5)
        prices[SPY] = _download(SPY)
    today = pd.Timestamp(datetime.now(timezone.utc).date())
    last = prices[SPY].index[-1] if not prices[SPY].empty else today
    missing = [t for t in wanted if not _is_recent(prices[t], last)]
    if missing:
        time.sleep(5)  # usually throttling
        for t in missing:
            again = _download(t)
            if len(again) > len(prices[t]):
                prices[t] = again
            time.sleep(0.5)
    if (today - last).days > 7:  # SPY itself is stale: nothing can be confirmed as recent
        return prices, wanted
    return prices, [t for t in wanted if not _is_recent(prices[t], last)]


# ── Monthly returns ──────────────────────────────────────────────────────────────

def monthly_returns(closes: dict[str, pd.Series], tickers: list[str], min_names: int = MIN_NAMES) -> pd.DataFrame:
    """Per month (PeriodIndex): `ret`, the average return over the tickers priced at both
    month ends, and `n`, how many there were. Months with fewer than min_names are left out."""
    month_end = {}
    for t in tickers:
        s = closes[t]
        m = s.groupby(s.index.to_period("M")).last()
        # Every month in between, so a gap can't turn two months into one return
        month_end[t] = m.reindex(pd.period_range(m.index[0], m.index[-1], freq="M"))
    rets = pd.DataFrame(month_end).pct_change(fill_method=None)
    out = pd.DataFrame({"ret": rets.mean(axis=1), "n": rets.notna().sum(axis=1)})
    return out[out["n"] >= min_names]


def _replace_rows(db: Session, key: str, rows: pd.DataFrame, basis: str) -> bool:
    """Replaces a key's rows unless that would thin out its history (same constituents, but a
    stored finished month now has fewer names or is gone). Returns whether it was replaced."""
    stored = db.query(IsmProxyReturn).filter_by(key=key).all()
    counts = {m.to_timestamp().date(): int(n) for m, n in rows["n"].items()}
    if any(r.final and r.basis == basis and counts.get(r.month, 0) < r.n_names for r in stored):
        return False
    this_month = datetime.now(timezone.utc).date().replace(day=1)
    db.query(IsmProxyReturn).filter_by(key=key).delete()
    for m, row in rows.iterrows():
        month = m.to_timestamp().date()
        db.add(IsmProxyReturn(
            key=key, month=month, ret=float(row["ret"]), n_names=int(row["n"]),
            basis=basis, final=month < this_month,
        ))
    db.flush()
    return True


def refresh_proxy_returns(
    db: Session,
    basket_ids: list[int] | None = None,
    fetched: tuple[dict[str, pd.Series], list[str]] | None = None,
) -> dict:
    """Recomputes the stored returns of all proxies (or only basket_ids) and SPY.
    `fetched`: the result of fetch_prices, when the caller already has it.
    Returns {"updated": n, "skipped": [{"name", "reason"}]}."""
    with _refresh_lock:
        today = datetime.now(timezone.utc).date()
        baskets = [b for b in basket_repo.list_proxies(db) if basket_ids is None or b.id in basket_ids]
        tickers_of = {
            b.id: [c.ticker for c in basket_repo.get_effective_constituents(db, b.id, as_of=today)] for b in baskets
        }
        names = {b.id: b.name for b in baskets}
        if not baskets:
            return {"updated": 0, "skipped": []}
        db.rollback()  # no open transaction while downloading for minutes

        closes, missing = fetched or fetch_prices([t for ts in tickers_of.values() for t in ts])
        gone = set(missing)
        updated, skipped = 0, []

        def store(key: str, name: str, tickers: list[str], min_names: int) -> None:
            nonlocal updated
            absent = sorted(gone.intersection(tickers))
            if absent or not tickers:
                skipped.append({"name": name, "reason": f"no recent price: {', '.join(absent) or 'no constituents'}"})
            elif _replace_rows(db, key, monthly_returns(closes, tickers, min_names), constituents_basis(tickers)):
                updated += 1
            else:
                skipped.append({"name": name, "reason": "incomplete price history, kept the stored returns"})

        try:
            store(SPY, SPY, [SPY], 1)
            for basket_id, tickers in tickers_of.items():
                # Edited or deleted while the prices were downloading: the next refresh handles it
                current = [c.ticker for c in basket_repo.get_effective_constituents(db, basket_id, as_of=today)]
                if constituents_basis(current) != constituents_basis(tickers):
                    skipped.append({"name": names[basket_id], "reason": "changed during the refresh"})
                    continue
                store(str(basket_id), names[basket_id], tickers, MIN_NAMES)
            db.commit()
        except Exception:
            db.rollback()
            raise

        for s in skipped:
            log.warning("ISM proxy returns not refreshed for %s: %s", s["name"], s["reason"])
        return {"updated": updated, "skipped": skipped}


def refresh_in_background(basket_ids: list[int] | None = None) -> None:
    """Background-task / scheduler wrapper: its own DB session, never raises."""
    from app.db.session import SessionLocal

    db = SessionLocal()
    try:
        result = refresh_proxy_returns(db, basket_ids)
        log.info("ISM proxy returns: %d updated, %d skipped.", result["updated"], len(result["skipped"]))
    except Exception:
        log.warning("ISM proxy returns refresh failed", exc_info=True)
    finally:
        db.close()


# ── Reading ──────────────────────────────────────────────────────────────────────

def load_returns(db: Session, basis_by_key: dict[str, str]) -> dict[str, dict[date, IsmProxyReturn]]:
    """{key: {month: row}} of the given keys, only rows computed from the current constituents."""
    out: dict[str, dict[date, IsmProxyReturn]] = defaultdict(dict)
    if basis_by_key:
        q = db.query(IsmProxyReturn).filter(IsmProxyReturn.key.in_(list(basis_by_key)))
        for row in q.order_by(IsmProxyReturn.month):
            if row.basis == basis_by_key[row.key]:
                out[row.key][row.month] = row
    return out


def add_months(month: date, k: int) -> date:
    i = month.year * 12 + month.month - 1 + k
    return date(i // 12, i % 12 + 1, 1)


def compound(rows: dict[date, IsmProxyReturn], end: date, months: int) -> float | None:
    """Compounded return of the `months` consecutive months ending in `end`; None if one is missing."""
    value = 1.0
    for k in range(months):
        row = rows.get(add_months(end, -k))
        if row is None:
            return None
        value *= 1 + row.ret
    return value - 1


def stored_period_returns(db: Session, tickers_by_basket: dict[int, list[str]]) -> dict[int, dict]:
    """{basket_id: {"ret_1m", "ret_3m", "ytd"}} for the Basket list. 1M and 3M end with the
    last finished month (the same for every proxy); YTD runs up to the stored live month."""
    basis = {str(i): constituents_basis(ts) for i, ts in tickers_by_basket.items()}
    rows = load_returns(db, basis)
    finished = [m for by_month in rows.values() for m, r in by_month.items() if r.final]
    if not finished:
        return {}
    end = max(finished)
    year = datetime.now(timezone.utc).date().year
    out = {}
    for key, by_month in rows.items():
        last = max(by_month)
        out[int(key)] = {
            "ret_1m": compound(by_month, end, 1),
            "ret_3m": compound(by_month, end, 3),
            "ytd": compound(by_month, last, last.month) if last.year == year else None,
        }
    return out
