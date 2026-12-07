"""
Basket service — business logic and orchestration for the Basket domain.
Delegates all persistence to app.repositories.basket (AD-1).
"""
import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timezone, datetime, timedelta

import pandas as pd
import yfinance as yf
from sqlalchemy.orm import Session

from app.models.basket import Basket, BasketRegime
from app.repositories import basket as basket_repo
from app.services import high_beta_momentum as hbm_service
from app.services.portfolio import _compute_beta, resolve_crypto_ticker, resolve_and_validate_tickers, is_known_crypto_symbol
from app.services.ism_returns import stored_period_returns
from app.services.ticker_aliases import resolve_ticker

log = logging.getLogger(__name__)

MIN_HOLDINGS = 5
MAX_HOLDINGS = 20
WEIGHTING_METHODS = ("equal", "market_cap")
SERIES_LOOKBACK_DAYS = 500  # covers 1Y/YTD/3M/1M/1W with margin, plus >=290 trading days
                            # so basket_regime's 260-day rolling vol-normalization window
                            # (+ its own 30-day warmup) has enough history to not always be null

# Plain ETF tickers, not raw index tickers — matches this codebase's convention everywhere
# else a benchmark is needed (market_regime.py/high_beta_momentum.py/portfolio.py all use
# "SPY", never "^GSPC"). Frontend keeps a matching copy of these labels (BasketDetailPage) —
# keep both in sync if this list changes.
COMPARISON_BENCHMARKS: dict[str, str] = {
    "SPY": "S&P 500",
    "QQQ": "Nasdaq 100",
    "DIA": "Dow Jones",
    "IWM": "Russell 2000",
    "BTC-USD": "Bitcoin",
}


class BasketValidationError(Exception):
    """Raised on a domain rule violation; the router maps this to a typed 400 (AD-12)."""


class TickerAmbiguousError(Exception):
    """Raised when a ticker matches both a real stock and a real cryptocurrency and the
    caller hasn't said which one was meant yet; the router maps this to a 409 carrying the
    candidates so the frontend can show a picker (see resolve_and_validate_tickers)."""

    def __init__(self, ambiguous: dict[str, dict]):
        self.ambiguous = ambiguous


def _fetch_market_cap(ticker: str) -> float | None:
    try:
        t = yf.Ticker(ticker)
        cap = getattr(t.fast_info, "market_cap", None)
        if not cap:
            # fast_info never populates market_cap for crypto pairs (confirmed empirically:
            # None for BTC-USD/ETH-USD/etc regardless of the coin) — the fuller .info dict
            # has it correctly. Only falls back here when fast_info came up empty, so normal
            # stocks/ETFs keep the fast path unchanged.
            cap = t.info.get("marketCap")
        return float(cap) if cap else None
    except Exception:
        log.warning("Basket market-cap fetch failed for %s", ticker, exc_info=True)
        return None


def _equal_weights(tickers: list[str]) -> dict[str, float]:
    weight = 1.0 / len(tickers)
    return {t: weight for t in tickers}


def _market_cap_weights(tickers: list[str]) -> dict[str, float]:
    with ThreadPoolExecutor(max_workers=min(len(tickers), 8)) as pool:
        caps = dict(zip(tickers, pool.map(_fetch_market_cap, tickers)))

    missing = [t for t, cap in caps.items() if not cap]
    if missing:
        raise BasketValidationError(
            f"Could not fetch market cap for: {', '.join(missing)}. "
            "Try Equal-weight, or remove/replace these tickers."
        )

    total = sum(caps.values())
    return {t: cap / total for t, cap in caps.items()}


def create_basket(
    db: Session,
    name: str,
    user_id: int,
    tickers: list[str],
    weighting_method: str,
    disambiguations: dict[str, str] | None = None,
) -> Basket:
    if not (MIN_HOLDINGS <= len(tickers) <= MAX_HOLDINGS):
        raise BasketValidationError(
            f"A Basket must have between {MIN_HOLDINGS} and {MAX_HOLDINGS} holdings "
            f"(got {len(tickers)})."
        )
    if weighting_method not in WEIGHTING_METHODS:
        raise BasketValidationError(
            f"Weighting method must be one of {WEIGHTING_METHODS} (got '{weighting_method}')."
        )
    if len(set(tickers)) != len(tickers):
        raise BasketValidationError("Duplicate tickers are not allowed in a Basket.")

    resolved_map, unresolved, ambiguous = resolve_and_validate_tickers(tickers, disambiguations)
    if ambiguous:
        raise TickerAmbiguousError(ambiguous)
    if unresolved:
        raise BasketValidationError(
            f"No price data available for: {', '.join(unresolved)} "
            "(ticker may be delisted, mistyped, or temporarily unavailable)."
        )
    tickers = [resolved_map[t] for t in tickers]
    if len(set(tickers)) != len(tickers):
        raise BasketValidationError(
            "Two of these tickers resolve to the same underlying asset — remove the duplicate."
        )

    weights = _equal_weights(tickers) if weighting_method == "equal" else _market_cap_weights(tickers)
    constituents = [{"ticker": t, "weight": weights[t]} for t in tickers]

    creation_date = datetime.now(timezone.utc).date()

    basket = basket_repo.create_basket(
        db,
        name=name,
        user_id=user_id,
        weighting_method=weighting_method,
        constituents=constituents,
        effective_date=creation_date,
    )

    # AD-8: creation writes exactly one synchronous BasketNav row — the only synchronous NAV write.
    basket_repo.add_nav_row(db, basket_id=basket.id, nav_date=creation_date, index_level=100)

    return basket


class SystemBasketForbidden(Exception):
    """Only an admin may edit or delete a system Basket (user_id NULL)."""


def _require_admin_for_system(basket: Basket, is_admin: bool) -> None:
    if basket.user_id is None and not is_admin:
        raise SystemBasketForbidden("Only an admin can change a system Basket.")


def _visible_to(basket: Basket, user_id: int) -> bool:
    """System (user_id NULL) or the caller's own Basket (AD-9-anticipated visibility rule)."""
    return basket.user_id is None or basket.user_id == user_id


def update_basket(
    db: Session,
    basket_id: int,
    user_id: int,
    name: str,
    tickers: list[str],
    weighting_method: str,
    disambiguations: dict[str, str] | None = None,
    is_admin: bool = False,
) -> Basket | None:
    """
    Edits a Basket's name/tickers/weighting, effective immediately (effective_date = today).
    Previously this scheduled the new weight-set for the next trading day (AD-8's original
    rationale: never rewrite a *persisted* NAV history) — but Story 1.2 (the persisted,
    point-in-time NAV table) was dropped, and _reconstruct_series always recomputes the whole
    lookback window live from whichever weight-set is currently effective, so there is no
    persisted history left to protect. Delaying the edit by a day no longer serves that
    purpose and only hides the user's own change from themselves until the next day. Prior
    (already-effective) weight-sets are still never modified or deleted — only a same-day
    repeat edit collapses into the latest one (basket_repo.update_basket's existing behavior).
    Users edit their own Baskets; a system Basket only an admin (SystemBasketForbidden).
    """
    basket = basket_repo.get_basket(db, basket_id)
    if not basket or not _visible_to(basket, user_id):
        return None
    _require_admin_for_system(basket, is_admin)
    if basket.basket_group:
        # ISM proxies hold stocks only: never ask about, or switch to, a same-named coin
        disambiguations = {t: "stock" for t in tickers}

    if not (MIN_HOLDINGS <= len(tickers) <= MAX_HOLDINGS):
        raise BasketValidationError(
            f"A Basket must have between {MIN_HOLDINGS} and {MAX_HOLDINGS} holdings "
            f"(got {len(tickers)})."
        )
    if weighting_method not in WEIGHTING_METHODS:
        raise BasketValidationError(
            f"Weighting method must be one of {WEIGHTING_METHODS} (got '{weighting_method}')."
        )
    if len(set(tickers)) != len(tickers):
        raise BasketValidationError("Duplicate tickers are not allowed in a Basket.")

    resolved_map, unresolved, ambiguous = resolve_and_validate_tickers(tickers, disambiguations)
    if ambiguous:
        raise TickerAmbiguousError(ambiguous)
    if unresolved:
        raise BasketValidationError(
            f"No price data available for: {', '.join(unresolved)} "
            "(ticker may be delisted, mistyped, or temporarily unavailable)."
        )
    if basket.basket_group:
        changed = [t for t in tickers if resolved_map[t] != t]
        if changed:
            raise BasketValidationError(
                f"Could not confirm a stock price for: {', '.join(changed)}. ISM proxies hold "
                "stocks only; try again later if Yahoo was temporarily unavailable."
            )
    tickers = [resolved_map[t] for t in tickers]
    if len(set(tickers)) != len(tickers):
        raise BasketValidationError(
            "Two of these tickers resolve to the same underlying asset — remove the duplicate."
        )

    weights = _equal_weights(tickers) if weighting_method == "equal" else _market_cap_weights(tickers)
    constituents = [{"ticker": t, "weight": weights[t]} for t in tickers]
    effective_date = datetime.now(timezone.utc).date()

    return basket_repo.update_basket(
        db,
        basket,
        name=name,
        weighting_method=weighting_method,
        constituents=constituents,
        effective_date=effective_date,
    )


def delete_basket(db: Session, basket_id: int, user_id: int, is_admin: bool = False) -> bool:
    """Deletes the caller's own Basket, or a system Basket for an admin (SystemBasketForbidden
    otherwise). Returns False if it doesn't exist or isn't visible to the caller, so the
    router can 404 instead of silently no-op-ing."""
    basket = basket_repo.get_basket(db, basket_id)
    if not basket or not _visible_to(basket, user_id):
        return False
    _require_admin_for_system(basket, is_admin)
    basket_repo.delete_basket(db, basket)
    return True


# ── Daily price cache ─────────────────────────────────────────────────────────
# Every daily price download (Close and High/Low/Close) goes through _price_frame: one
# yfinance download per ticker holds the full daily history from the earliest start asked
# for so far, and a request for a later start or an end date is a slice of it. Entries are
# kept for PRICE_CACHE_TTL_S so live prices during the trading day stay current; a per-ticker
# lock makes parallel requests for the same ticker (Baskets download in threads) wait for
# one download instead of each starting their own.
PRICE_CACHE_TTL_S = 300
PRICE_CACHE_MAX = 600   # tickers kept; the oldest entry is dropped beyond that

_OHLC = ["High", "Low", "Close"]
_price_cache: dict[str, tuple[float, str, pd.DataFrame]] = {}   # ticker → (fetched at, from, frame)
_price_locks: dict[str, threading.Lock] = {}
_price_locks_guard = threading.Lock()


def _yf_ohlc(ticker: str, start: str | None, end: str | None = None) -> pd.DataFrame:
    """One yfinance daily download → High/Low/Close frame (empty frame if there's no data).
    yfinance treats an explicit end=None differently from omitting the kwarg entirely —
    passing None resolves to "now" internally and raises when start is in the future, instead
    of the clean empty result omitting `end` gives. Only pass it through when it's real."""
    kwargs = {"end": end} if end is not None else {}
    raw = yf.download(ticker, start=start, interval="1d", auto_adjust=True, progress=False, **kwargs)
    if raw.empty:
        return pd.DataFrame(columns=_OHLC)
    if isinstance(raw.columns, pd.MultiIndex):
        cols = {}
        for field in _OHLC:
            for key in [(field, ticker), (ticker, field)]:
                if key in raw.columns:
                    cols[field] = raw[key]
                    break
        if "Close" not in cols:
            return pd.DataFrame(columns=_OHLC)
        return pd.DataFrame(cols).reindex(columns=_OHLC)
    return raw.reindex(columns=_OHLC)


def _price_frame(ticker: str, start: str | None, end: str | None = None) -> pd.DataFrame:
    """Daily High/Low/Close for [start, end) from the cache, downloading only when needed."""
    if start is None:
        return _yf_ohlc(ticker, None, end)
    start = pd.Timestamp(start).strftime("%Y-%m-%d")
    key = ticker.upper()
    with _price_locks_guard:
        lock = _price_locks.setdefault(key, threading.Lock())
    with lock:
        hit = _price_cache.get(key)
        fresh = hit is not None and time.monotonic() - hit[0] < PRICE_CACHE_TTL_S
        if fresh and start >= hit[1]:
            frame = hit[2]
        else:
            # Keep the widest history seen so far, so a shorter window later is still a hit.
            fetch_from = min(start, hit[1]) if hit is not None else start
            frame = _yf_ohlc(ticker, fetch_from)
            with _price_locks_guard:
                _price_cache[key] = (time.monotonic(), fetch_from, frame)
                if len(_price_cache) > PRICE_CACHE_MAX:
                    oldest = min(_price_cache, key=lambda k: _price_cache[k][0])
                    _price_cache.pop(oldest, None)
    out = frame[frame.index >= pd.Timestamp(start)]
    if end is not None:
        out = out[out.index < pd.Timestamp(end)]
    return out.copy()


def _download_close_raw(ticker: str, start: str, end: str | None = None) -> pd.Series:
    try:
        frame = _price_frame(ticker, start, end)
        if frame.empty:
            return pd.Series(dtype=float, name=ticker)
        return frame["Close"].rename(ticker)
    except Exception as e:
        log.warning("Basket price download failed for %s: %s", ticker, e)
        return pd.Series(dtype=float, name=ticker)


def _download_close(ticker: str, start: str, end: str | None = None) -> pd.Series:
    """Same shape as market_regime.py's _dl helper — one ticker's daily Close series.
    `end` is optional (omit for "through today", matching yf.download's own default) —
    added for asset_price_provider.py's arbitrary-window callers; existing callers that
    never pass it keep today's exact behavior.

    Covers a bare crypto symbol typed anywhere a raw ticker is accepted (e.g.
    AssetSelector's Ticker mode on Correlation/Beta/Volatility), transparently to every
    caller of this function. Two cases: (1) the raw ticker is a *known* crypto symbol
    (KNOWN_CRYPTO_SYMBOLS) — several of these coincidentally collide with a real,
    unrelated stock ticker (e.g. "BTC", "ETH", "TRX" — confirmed empirically), so the
    crypto pair is resolved and preferred *before* even trying the raw ticker, skipping a
    wasted call for data nobody wants; (2) any other ticker that comes back empty gets one
    resolve_crypto_ticker() retry — covers less common coins not on the known list, as
    long as they don't also happen to collide with an unrelated real ticker. The returned
    Series keeps the *original* ticker as its name even when the resolved symbol differs,
    so callers that key by the ticker they asked for (e.g. _reconstruct_series's weight
    lookup) keep working unchanged.

    Index names ("SPX", "S&P 500", …) resolve to their Yahoo symbol first (ticker_aliases)."""
    index = resolve_ticker(ticker)
    if index != ticker:
        return _download_close_raw(index, start, end).rename(ticker)

    if is_known_crypto_symbol(ticker):
        resolved = resolve_crypto_ticker(ticker)
        if resolved:
            series = _download_close_raw(resolved, start, end)
            if not series.empty:
                return series.rename(ticker)

    series = _download_close_raw(ticker, start, end)
    if series.empty:
        resolved = resolve_crypto_ticker(ticker)
        if resolved and resolved != ticker:
            series = _download_close_raw(resolved, start, end).rename(ticker)
    return series


def _download_ohlc_raw(ticker: str, start: str, end: str | None = None) -> pd.DataFrame:
    try:
        frame = _price_frame(ticker, start, end)
        if frame.empty or frame[_OHLC].isna().all().any():
            return pd.DataFrame(columns=_OHLC)
        return frame
    except Exception as e:
        log.warning("Basket OHLC download failed for %s: %s", ticker, e)
        return pd.DataFrame(columns=_OHLC)


def _download_ohlc(ticker: str, start: str, end: str | None = None) -> pd.DataFrame:
    """Same yfinance call as _download_close, but keeps High/Low/Close instead of discarding
    two of them — for callers (services/volatility.py's ATR) that need the full daily range,
    not just the Close. Same end=None-vs-omitted guard, and the same known-crypto-preferred
    plus empty-result-fallback resolution as _download_close (see its docstring)."""
    index = resolve_ticker(ticker)
    if index != ticker:
        return _download_ohlc_raw(index, start, end)

    if is_known_crypto_symbol(ticker):
        resolved = resolve_crypto_ticker(ticker)
        if resolved:
            df = _download_ohlc_raw(resolved, start, end)
            if not df.empty:
                return df

    df = _download_ohlc_raw(ticker, start, end)
    if df.empty:
        resolved = resolve_crypto_ticker(ticker)
        if resolved and resolved != ticker:
            df = _download_ohlc_raw(resolved, start, end)
    return df


def _reconstruct_series(
    tickers: list[str], weights: dict[str, float], start: str | None = None, end: str | None = None
) -> dict:
    """
    Fixed-weight buy-and-hold index for the given tickers/weights — a basket held like an ETF:
    dollar-weighted at the start of the lookback window, never rebalanced. This is the single
    source of truth for every Basket price figure shown anywhere (list cards, detail KPI strip,
    the chart, and per-holding performance/contribution) — computed live on every request, not
    persisted. Story 1.2 (a daily job extending BasketNav forward) was deliberately dropped —
    its premise (NAV "frozen" without it) no longer held once this function existed; BasketNav
    stays write-only (one day-zero row from creation, never read) unless a concrete future need
    (e.g. Epic 4 backtesting) actually requires persisted history.

    `start`/`end` are optional overrides of the default SERIES_LOOKBACK_DAYS window — added for
    asset_price_provider.py's arbitrary-window callers; existing callers that never pass them
    keep today's exact ~500-day-lookback behavior.

    Returns {} dates/index_level/ticker_prices, all empty, if fewer than 2 common trading days
    are available across every ticker.
    """
    if start is None:
        start = (datetime.now(timezone.utc).date() - timedelta(days=SERIES_LOOKBACK_DAYS)).isoformat()

    with ThreadPoolExecutor(max_workers=min(len(tickers), 8)) as pool:
        closes = list(pool.map(lambda t: _download_close(t, start, end), tickers))

    df = pd.concat(closes, axis=1).dropna(how="any")
    if len(df) < 2:
        return {"dates": [], "index_level": [], "ticker_prices": {}}

    # value_t = sum(weight_i * price_i_t / price_i_0), indexed to 100 at the first common date.
    normalized = df / df.iloc[0]
    weight_vec = pd.Series(weights).reindex(df.columns)
    index_level = 100 * (normalized * weight_vec).sum(axis=1)

    return {
        "dates": [d.strftime("%Y-%m-%d") for d in df.index],
        "index_level": [round(float(v), 4) for v in index_level],
        "ticker_prices": {t: [round(float(v), 4) for v in df[t]] for t in df.columns},
    }


def _latest_and_change(index_level: list[float]) -> tuple[float | None, float | None]:
    if not index_level:
        return None, None
    latest = index_level[-1]
    change = (index_level[-1] / index_level[-2] - 1) if len(index_level) >= 2 else None
    return latest, change


def _ytd_change(dates: list[str], index_level: list[float]) -> float | None:
    """Year-to-date change of a series that's already a real, correctly-weighted NAV — used
    only for HBM (see _hbm_as_basket_entry), whose hbm_index_level reflects its own actual
    periodic rebalancing, so a raw ratio is the right "real return" measure there. NOT used
    for custom Baskets — see _ytd_change_reseeded for those."""
    if not dates or not index_level:
        return None
    ytd_start = f"{datetime.now(timezone.utc).year}-01-01"
    idx = next((i for i, d in enumerate(dates) if d >= ytd_start), None)
    if idx is None:
        return None
    base = index_level[idx]
    if not base:
        return None
    return round(index_level[-1] / base - 1, 4)


def _ytd_change_reseeded(dates: list[str], ticker_prices: dict[str, list], weights: dict[str, float]) -> float | None:
    """Year-to-date change for a custom Basket, assuming a fresh rebalance to target weight
    on the first trading day of the year — mirrors the Basket detail page's rebaseWeighted/
    computeRangeChanges (frontend baskets/[id]/page.jsx), so this list-card figure agrees
    with what the detail page itself shows when YTD is selected there, instead of the real
    (never-rebalanced) buy-and-hold ratio a single index_level ratio would give — that ratio
    can be dominated by whichever holding happened to already be a huge share of the Basket
    by New Year's, not by this year's own performance (the "ZEC vs HYPE" case this replaced)."""
    if not dates or not ticker_prices or not weights:
        return None
    ytd_start = f"{datetime.now(timezone.utc).year}-01-01"
    idx = next((i for i, d in enumerate(dates) if d >= ytd_start), None)
    if idx is None:
        return None
    total = 0.0
    for ticker, weight in weights.items():
        prices = ticker_prices.get(ticker)
        if not prices or idx >= len(prices):
            return None
        p0, p1 = prices[idx], prices[-1]
        if not p0 or p1 is None:
            return None
        total += weight * (p1 / p0)
    return round(total - 1, 4)


def _cagr(dates: list[str], index_level: list[float]) -> float | None:
    """Annualized return over the full retroactively-reconstructed window — same "held these
    weights the whole window" philosophy as the YTD/1Y Change KPIs (_reconstruct_series always
    applies the Basket's current weights across its whole lookback window regardless of when
    the Basket itself was actually created), not anchored to the Basket's real creation date.
    None under 30 days of window: an annualized rate from a handful of days is more misleading
    than informative, not a real CAGR — this can only happen right after SERIES_LOOKBACK_DAYS
    itself is ever shortened, since the window is normally ~500 days regardless of Basket age."""
    if not dates or len(dates) < 2 or not index_level:
        return None
    days_elapsed = (date.fromisoformat(dates[-1]) - date.fromisoformat(dates[0])).days
    if days_elapsed < 30:
        return None
    base = index_level[0]
    if not base:
        return None
    years = days_elapsed / 365.25
    return round((index_level[-1] / base) ** (1 / years) - 1, 4)


def _beta_vs_spy(dates: list[str], index_level: list[float]) -> float | None:
    """Single Basket-level beta vs. SPY — covariance/variance of daily returns over the
    reconstructed window (not HBM's per-holding-averaged beta; one portfolio-level number).
    Reuses services.portfolio._compute_beta for the actual cov/var math; the length guards
    here are stricter than that function's own (which falls back to a 1.0 default beta on
    thin data) since a Basket KPI should show "—" rather than a silently-assumed market beta."""
    if len(dates) < 30:
        return None
    spy = _download_close("SPY", dates[0])
    if spy.empty:
        return None
    aligned = pd.DataFrame({
        "basket": pd.Series(index_level, index=pd.to_datetime(dates)),
        "spy": spy,
    }).dropna()
    if len(aligned) < 30:
        return None
    basket_ret = aligned["basket"].pct_change().dropna()
    spy_ret = aligned["spy"].pct_change().dropna()
    if len(basket_ret) < 10 or len(spy_ret) < 10:
        return None
    return round(_compute_beta(basket_ret, spy_ret), 4)


def _basket_dict(
    b: Basket, series: dict, tickers: list[str], weights: dict[str, float], regime: BasketRegime | None = None
) -> dict:
    index_level = series.get("index_level", [])
    _, nav_change_pct = _latest_and_change(index_level)
    ytd_change_pct = _ytd_change_reseeded(series.get("dates", []), series.get("ticker_prices", {}), weights)
    return {
        "id": b.id,
        "name": b.name,
        "user_id": b.user_id,
        "weighting_method": b.weighting_method,
        "basket_group": b.basket_group,
        "created_at": b.created_at,
        "ytd_change_pct": ytd_change_pct,
        "nav_change_pct": nav_change_pct,
        "tickers": tickers,
        # Sourced from the persisted BasketRegime table (basket_regime_daily, Story 3.2) —
        # a cheap DB read, never a live recompute, so every card on the list page can show
        # one without paying for the full regime methodology per Basket per request.
        "regime_score": regime.score01 if regime else None,
        "regime_label": regime.regime if regime else None,
    }


HBM_SYNTHETIC_ID = -1  # sentinel — real basket ids are positive SERIAL, never collides

# Latest HBM regime ({"score01", "label"}) for its overview card. HBM has no basket row, so the
# basket_regime table can't hold it; basket_regime fills this whenever it scores HBM (detail page,
# nightly job) and the first list request after a restart starts a background scoring.
_hbm_regime_latest: dict = {}
_hbm_regime_refreshing = threading.Event()


def _ensure_hbm_regime_in_background() -> None:
    if _hbm_regime_latest or _hbm_regime_refreshing.is_set():
        return
    _hbm_regime_refreshing.set()

    def run():
        from app.db.session import SessionLocal
        from app.services.basket_regime import refresh_hbm_regime
        db = SessionLocal()
        try:
            refresh_hbm_regime(db)
        except Exception:
            log.warning("HBM regime background scoring failed", exc_info=True)
        finally:
            db.close()
            _hbm_regime_refreshing.clear()

    threading.Thread(target=run, daemon=True).start()


def _hbm_as_basket_entry(db: Session) -> dict | None:
    """Projects the legacy High Beta Momentum basket's own, separate tables (hbm_index_level/
    hbm_holding — AD-7, never touched or migrated) into a Basket-shaped dict for the list.
    Read-only: only calls high_beta_momentum's existing read helpers. None if HBM hasn't been
    seeded yet (no /admin/high-beta-momentum "Build" run), so no dead/empty card shows.
    Its detail page is the normal Basket page (/baskets/high-beta-momentum, id -1): the -1
    branches in get_basket_detail/get_basket_series/get_basket_compare and
    basket_regime.compute_basket_regime serve it from HBM's own tables."""
    series = hbm_service.get_index_series(db)
    if not series["dates"]:
        return None
    holdings = hbm_service.get_holdings(db, None)  # None = latest rebalance
    tickers = [r["ticker"] for r in holdings["rows"]]
    _, nav_change_pct = _latest_and_change(series["index_level"])
    ytd_change_pct = _ytd_change(series["dates"], series["index_level"])
    return {
        "id": HBM_SYNTHETIC_ID,
        "name": "High Beta Momentum",
        "user_id": None,  # renders the existing SYSTEM badge, same convention as a global Basket
        "weighting_method": "equal",
        "created_at": datetime.fromisoformat(series["dates"][0]).replace(tzinfo=timezone.utc),
        "ytd_change_pct": ytd_change_pct,
        "nav_change_pct": nav_change_pct,
        "tickers": tickers,
        "cagr": None,
        "beta_vs_spy": None,
        "num_holdings": len(tickers),
        "regime_score": _hbm_regime_latest.get("score01"),
        "regime_label": _hbm_regime_latest.get("label"),
    }


HBM_REGIME_LOOKBACK_DAYS = 365 * 3  # regime needs ~1.3y warmup; 3y keeps the breadth download small


def _hbm_detail(db: Session) -> dict | None:
    """The detail-page header for High Beta Momentum: the list entry plus beta vs SPY (its own
    NAV over the last SERIES_LOOKBACK_DAYS, like custom Baskets) and CAGR since inception."""
    entry = _hbm_as_basket_entry(db)
    if entry is None:
        return None
    series = hbm_service.get_index_series(db)
    dates, levels = series["dates"], series["index_level"]
    start = (datetime.now(timezone.utc).date() - timedelta(days=SERIES_LOOKBACK_DAYS)).isoformat()
    recent = [i for i, d in enumerate(dates) if d >= start]
    if recent:
        entry["beta_vs_spy"] = _beta_vs_spy([dates[i] for i in recent], [levels[i] for i in recent])
    entry["cagr"] = _cagr(dates, levels)
    return entry


def _hbm_series(db: Session) -> dict:
    """HBM for the detail page: its stored, monthly-rebalanced NAV. kind "index" tells the page
    to rebase this series directly; the custom-Basket reconstruction from today's holdings
    would be wrong for a basket whose members change every month."""
    series = hbm_service.get_index_series(db)
    return {"kind": "index", "dates": series["dates"], "index_level": series["index_level"], "holdings": []}


def _hbm_series_with_prices(db: Session) -> dict:
    """HBM NAV (last HBM_REGIME_LOOKBACK_DAYS) plus the current holdings' closes aligned to it,
    the {dates, index_level, ticker_prices} shape basket_regime scores."""
    series = hbm_service.get_index_series(db)
    start = (datetime.now(timezone.utc).date() - timedelta(days=HBM_REGIME_LOOKBACK_DAYS)).isoformat()
    idx = [i for i, d in enumerate(series["dates"]) if d >= start]
    if len(idx) < 2:
        return {"dates": [], "index_level": [], "ticker_prices": {}}
    dates = [series["dates"][i] for i in idx]
    tickers = [r["ticker"] for r in hbm_service.get_holdings(db, None)["rows"]]
    with ThreadPoolExecutor(max_workers=8) as pool:
        closes = list(pool.map(lambda t: _download_close(t, start), tickers))
    dt = pd.to_datetime(dates)
    prices = {c.name: [None if pd.isna(v) else float(v) for v in c.reindex(dt)] for c in closes if not c.empty}
    return {"dates": dates, "index_level": [series["index_level"][i] for i in idx], "ticker_prices": prices}


def list_basket_options(db: Session, user_id: int) -> list[dict]:
    """The Baskets a user can pick in a dropdown (theirs, system ones, ISM proxies and High Beta
    Momentum once it's built): id, name, owner and group only — no prices, so it costs one
    query instead of list_baskets' live returns and regime work."""
    from sqlalchemy import select
    from app.models.high_beta_momentum import HbmIndexLevel

    rows = [
        {"id": b.id, "name": b.name, "user_id": b.user_id, "basket_group": b.basket_group}
        for b in basket_repo.list_baskets(db, user_id=user_id)
    ]
    hbm_built = db.execute(select(HbmIndexLevel.date).limit(1)).first() is not None
    if hbm_built:
        rows.insert(0, {"id": HBM_SYNTHETIC_ID, "name": "High Beta Momentum", "user_id": None, "basket_group": None})
    return rows


def list_baskets(db: Session, user_id: int) -> list[dict]:
    """Baskets enriched with a live-reconstructed YTD change and 1D change (see _reconstruct_series),
    with the legacy High Beta Momentum basket prepended as a synthetic entry (Story 1.4)."""
    hbm_entry = _hbm_as_basket_entry(db)
    prefix = [hbm_entry] if hbm_entry else []
    if hbm_entry:
        _ensure_hbm_regime_in_background()

    baskets = basket_repo.list_baskets(db, user_id=user_id)
    if not baskets:
        return prefix

    today = datetime.now(timezone.utc).date()
    # DB reads happen up front, single-threaded — Session isn't safe for concurrent use.
    # Only the pure yfinance/pandas computation below is parallelized across Baskets.
    constituents_by_basket = {b.id: basket_repo.get_effective_constituents(db, b.id, as_of=today) for b in baskets}
    regime_by_basket = basket_repo.latest_regime_by_basket(db, [b.id for b in baskets])

    # ISM proxies come from the database only: pricing their ~350 holdings here would hit
    # Yahoo on every page that loads the Basket list
    proxy_returns = stored_period_returns(
        db, {b.id: [c.ticker for c in constituents_by_basket[b.id]] for b in baskets if b.basket_group}
    )

    def _compute(b: Basket) -> dict:
        constituents = constituents_by_basket[b.id]
        regime = regime_by_basket.get(b.id)
        if b.basket_group:
            tickers = [c.ticker for c in constituents]
            stored = proxy_returns.get(b.id, {})
            return {
                **_basket_dict(b, {}, tickers, {}, regime),
                "num_holdings": len(tickers),
                "ret_1m": stored.get("ret_1m"),
                "ret_3m": stored.get("ret_3m"),
                "ytd_change_pct": stored.get("ytd"),
            }
        if not constituents:
            return _basket_dict(b, {}, [], {}, regime)
        tickers = [c.ticker for c in constituents]
        weights = {c.ticker: c.weight for c in constituents}
        return _basket_dict(b, _reconstruct_series(tickers, weights), tickers, weights, regime)

    with ThreadPoolExecutor(max_workers=min(len(baskets), 4)) as pool:
        return prefix + list(pool.map(_compute, baskets))


def get_basket_detail(db: Session, basket_id: int, user_id: int) -> dict | None:
    if basket_id == HBM_SYNTHETIC_ID:
        return _hbm_detail(db)
    basket = basket_repo.get_basket(db, basket_id)
    if not basket or not _visible_to(basket, user_id):
        return None
    constituents = basket_repo.get_effective_constituents(db, basket_id, as_of=datetime.now(timezone.utc).date())
    if not constituents:
        return {**_basket_dict(basket, {}, [], {}), "cagr": None, "beta_vs_spy": None, "num_holdings": 0}
    tickers = [c.ticker for c in constituents]
    weights = {c.ticker: c.weight for c in constituents}
    series = _reconstruct_series(tickers, weights)
    result = _basket_dict(basket, series, tickers, weights)
    result["cagr"] = _cagr(series.get("dates", []), series.get("index_level", []))
    result["beta_vs_spy"] = _beta_vs_spy(series.get("dates", []), series.get("index_level", []))
    result["num_holdings"] = len(tickers)
    return result


SERIES_FULL_HISTORY_YEARS = 11  # matches correlation.py/beta.py/volatility.py's FETCH_YEARS
                                 # convention — long enough for the detail page's 3Y/5Y/Max
                                 # range options, unlike the default SERIES_LOOKBACK_DAYS
                                 # (~2y) used everywhere else a Basket's price series is
                                 # needed (list cards, regime, etc.) that don't need this depth.


def get_basket_series(db: Session, basket_id: int, user_id: int) -> dict | None:
    """Full reconstructed series plus a per-holding breakdown (ticker, weight, aligned prices)
    for the frontend to derive performance/contribution over whichever range is selected —
    including a from-scratch, target-weight reconstruction per range (see the detail page's
    rebaseWeighted()), which is why this fetches SERIES_FULL_HISTORY_YEARS back rather than
    the shorter default SERIES_LOOKBACK_DAYS other Basket price callers use."""
    if basket_id == HBM_SYNTHETIC_ID:
        return _hbm_series(db)
    basket = basket_repo.get_basket(db, basket_id)
    if not basket or not _visible_to(basket, user_id):
        return None

    constituents = basket_repo.get_effective_constituents(db, basket_id, as_of=datetime.now(timezone.utc).date())
    if not constituents:
        return {"dates": [], "index_level": [], "holdings": []}

    tickers = [c.ticker for c in constituents]
    weights = {c.ticker: c.weight for c in constituents}
    start = (datetime.now(timezone.utc).date() - timedelta(days=365 * SERIES_FULL_HISTORY_YEARS)).isoformat()
    series = _reconstruct_series(tickers, weights, start=start)

    holdings = [
        {"ticker": t, "weight": weights[t], "prices": series["ticker_prices"].get(t, [])}
        for t in tickers
    ]
    return {"dates": series["dates"], "index_level": series["index_level"], "holdings": holdings}


def get_basket_compare(db: Session, basket_id: int, user_id: int, ticker: str) -> dict | None:
    """
    One comparison ticker's own price series, for the frontend to overlay on the Basket
    chart. Deliberately NOT aligned to the Basket's own dates — the frontend independently
    rebases both series to 100 at the same target calendar date (the existing rebase()
    helper), and the chart component already supports two datasets with independent date
    arrays, so no backend-side date-alignment is needed.
    """
    ticker = ticker.strip().upper()
    if basket_id == HBM_SYNTHETIC_ID:
        constituent_tickers = {r["ticker"] for r in hbm_service.get_holdings(db, None)["rows"]}
    else:
        basket = basket_repo.get_basket(db, basket_id)
        if not basket or not _visible_to(basket, user_id):
            return None
        constituent_tickers = {
            c.ticker for c in basket_repo.get_effective_constituents(db, basket_id, as_of=datetime.now(timezone.utc).date())
        }
    if ticker not in COMPARISON_BENCHMARKS and ticker not in constituent_tickers:
        raise BasketValidationError(
            f"'{ticker}' is not a recognized comparison ticker — choose one of "
            f"{', '.join(COMPARISON_BENCHMARKS)} or one of this Basket's own holdings."
        )

    start = (datetime.now(timezone.utc).date() - timedelta(days=SERIES_LOOKBACK_DAYS)).isoformat()
    closes = _download_close(ticker, start).dropna()

    return {
        "ticker": ticker,
        "dates": [d.strftime("%Y-%m-%d") for d in closes.index],
        "prices": [round(float(v), 4) for v in closes],
    }
