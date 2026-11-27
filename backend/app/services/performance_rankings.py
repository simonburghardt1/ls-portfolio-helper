"""
Performance rankings: the return of a set of instruments per US trading day or per week,
ranked best to worst for each period. Sets: the cross-asset classes, the SPDR sector ETFs,
the user's Baskets, or a user's own table (models.ranking_table).

Everything is measured close to close on US trading days, so all instruments share the same
moments: prices come through get_price_series, which puts every series on SPY's trading
calendar; Bitcoin and Ethereum through their spot ETFs (IBIT, ETHA), so a Monday includes the
weekend's move, like for every other asset. Weeks are the trading days of a calendar week
(Friday close to Friday close); the running day/week shows its return so far, marked live.

Altcoins have no ETF with enough history: an equal-weighted basket of large non-BTC/ETH
coins, rebalanced daily, compounded up to each trading day (their daily close is 00:00 UTC,
a few hours off the US close). Prices are kept in memory for 30 minutes per instrument.
"""
import datetime
import threading

import numpy as np
import pandas as pd
from sqlalchemy.orm import Session

from app.services.basket import _download_close
from app.services.asset_price_provider import get_price_series
from app.services.stock_regime import SECTOR_ETFS

# Instruments: {key, label, type, id}; type "coins" = equal-weighted coin basket (id = tickers)
CROSS_ASSET = [
    {"key": "bitcoin",    "label": "Bitcoin",       "type": "stock", "id": "IBIT"},
    {"key": "ethereum",   "label": "Ethereum",      "type": "stock", "id": "ETHA"},
    {"key": "altcoins",   "label": "Altcoins",      "type": "coins", "id": ["SOL-USD", "XRP-USD", "BNB-USD", "DOGE-USD", "ADA-USD"]},
    {"key": "nasdaq",     "label": "Nasdaq",        "type": "stock", "id": "QQQ"},
    {"key": "sp500",      "label": "S&P 500",       "type": "stock", "id": "SPY"},
    {"key": "russell",    "label": "Russell 2000",  "type": "stock", "id": "IWM"},
    {"key": "gold",       "label": "Gold",          "type": "stock", "id": "GLD"},
    {"key": "brent",      "label": "Brent Oil",     "type": "stock", "id": "BZ=F"},
    {"key": "treasuries", "label": "US Treasuries", "type": "stock", "id": "TLT"},
]

SECTOR_LABELS = {
    "Technology": "Technology", "Financial Services": "Financials", "Healthcare": "Health Care",
    "Consumer Cyclical": "Discretionary", "Consumer Defensive": "Staples", "Energy": "Energy",
    "Industrials": "Industrials", "Basic Materials": "Materials", "Utilities": "Utilities",
    "Real Estate": "Real Estate", "Communication Services": "Communication",
}
SECTORS = sorted(
    [{"key": etf.lower(), "label": f"{SECTOR_LABELS[s]} ({etf})", "type": "stock", "id": etf} for s, etf in SECTOR_ETFS.items()],
    key=lambda i: i["id"],
) + [{"key": "spy", "label": "S&P 500 (SPY)", "type": "stock", "id": "SPY"}]

FREQS = ("weekly", "daily")
MAX_PERIODS = 52
CACHE_TTL = datetime.timedelta(minutes=30)
HISTORY_DAYS = 420  # enough for 52 weeks

_cache: dict[str, tuple[datetime.datetime, pd.Series]] = {}
_lock = threading.Lock()


def _start() -> str:
    return (datetime.date.today() - datetime.timedelta(days=HISTORY_DAYS)).isoformat()


def _cached(key: str, load) -> pd.Series:
    with _lock:
        hit = _cache.get(key)
        if hit and datetime.datetime.now() - hit[0] < CACHE_TTL:
            return hit[1]
    value = load()
    with _lock:
        _cache[key] = (datetime.datetime.now(), value)
    return value


def _spy() -> pd.Series:
    return _cached("spy-calendar", lambda: _download_close("SPY", _start()).dropna())


def _normalize(s: pd.Series) -> pd.Series:
    s = s.copy()
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize()
    return s[~s.index.duplicated(keep="last")].sort_index()


def _returns_on_trading_days(db: Session, inst: dict, trading: pd.DatetimeIndex) -> pd.Series:
    """Close-to-close return per US trading day."""
    if inst["type"] == "coins":
        def load():
            # Each coin's calendar-day returns, averaged (equal weight, daily rebalanced),
            # then compounded into the trading day they lead up to
            rets = pd.concat([_normalize(_download_close(t, _start()).dropna()).pct_change() for t in inst["id"]], axis=1)
            daily = rets.mean(axis=1, skipna=True).dropna()
            group = pd.Series(trading, index=trading).reindex(daily.index, method="bfill")
            return daily[group.notna()].groupby(group.dropna()).apply(lambda r: float(np.prod(1 + r.values) - 1))
        return _cached(f"coins:{','.join(inst['id'])}", load).reindex(trading)

    def load():
        price = get_price_series(db, inst["type"], str(inst["id"]), _start(), spy_series=_spy())
        return _normalize(price.dropna()).pct_change()
    return _cached(f"{inst['type']}:{inst['id']}", load).reindex(trading)


def _compound(r: pd.Series) -> float | None:
    r = r.dropna()
    return None if r.empty else float(np.prod(1 + r.values) - 1)


def rank_instruments(db: Session, instruments: list[dict], freq: str, periods: int) -> dict:
    trading = _normalize(_spy()).index[1:]
    td = pd.DataFrame({i["key"]: _returns_on_trading_days(db, i, trading) for i in instruments}, index=trading)
    td = td.dropna(how="all")
    assets = [
        {"key": i["key"], "label": i["label"], "tickers": i["id"] if isinstance(i["id"], list) else [str(i["id"])]}
        for i in instruments if i["key"] in td.columns and td[i["key"]].notna().any()
    ]
    if td.empty:
        return {"freq": freq, "assets": assets, "periods": []}

    today = pd.Timestamp(datetime.date.today())
    out = []
    if freq == "weekly":
        for wk, block in td.groupby(td.index.to_period("W-SUN")):
            out.append({
                "label": f"W{wk.start_time.isocalendar()[1]:02d}",
                "start": block.index[0].strftime("%Y-%m-%d"),
                "end": block.index[-1].strftime("%Y-%m-%d"),
                "live": wk.end_time.normalize() >= today,  # running week, return so far
                "returns": {k: _compound(block[k]) for k in td.columns},
            })
    else:
        for day, row in td.iterrows():
            out.append({
                "label": day.strftime("%a"),
                "start": day.strftime("%Y-%m-%d"),
                "end": day.strftime("%Y-%m-%d"),
                "live": day == today,  # today's session isn't closed yet
                "returns": {k: (None if pd.isna(row[k]) else float(row[k])) for k in td.columns},
            })

    out = out[-periods:]
    for p in out:
        ranked = sorted(((k, v) for k, v in p["returns"].items() if v is not None), key=lambda kv: kv[1], reverse=True)
        p["ranking"] = [{"key": k, "ret": round(v, 6)} for k, v in ranked]
        del p["returns"]

    return {"freq": freq, "assets": assets, "periods": out}


def items_to_instruments(items: list[dict]) -> list[dict]:
    """A saved table's / the Basket list's entries as instruments (key unique per entry)."""
    return [{"key": f"{it['type']}-{it['id']}", "label": it.get("label") or str(it["id"]), "type": it["type"], "id": it["id"]} for it in items]
