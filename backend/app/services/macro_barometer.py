"""
Macro barometer for the Macro Dashboard: where the US economy stands, and how the S&P 500 has
done in each macro regime.

- Pillars (Growth, Labor, Inflation, Sentiment, Rates & Liquidity, Market) made of indicators.
  Each indicator gets a signal: +1 supportive, 0 neutral, -1 headwind, from a simple rule
  (INDICATORS below — thresholds live there so they're easy to tune). A pillar is the mean of
  its signals: >= 0.34 tailwind, <= -0.34 headwind, else neutral.
- Regime quadrant (monthly): momentum = 3-month average minus the same 6 months earlier.
  Growth momentum is that of the ISM Manufacturing PMI, mixed 50/50 (GROWTH_WEIGHTS) with the
  ISM Services momentum wherever Services has the history for it — the economy is far more
  service-based since the late 1990s. ISM only introduced the Services PMI in 2008; before that
  its services headline was the Business Activity Index (our data from 1997-07), which stands in
  until the PMI has its own momentum history. So the mix starts 1998-04. Momenta are mixed and
  joined, not PMI levels, so neither switch jumps (the series run at different levels). Inflation
  momentum is that of CPI YoY. Growth up/down x inflation up/down = Reflation, Goldilocks,
  Stagflation, Slowdown.
- S&P 500 per regime: month-end ^GSPC closes. The regime of data month m is applied to the S&P
  return of month m+2, because ISM and CPI for month m are published during month m+1 — so the
  statistics only use what was known at the time (revisions aside).
"""
import logging
import time
from dataclasses import dataclass
from typing import Callable

import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.ism import IsmMfgReport
from app.models.ism_services import IsmSvcReport
from app.models.macro_cache import MacroCache
from app.models.market_data import MarketRegimeRow
from app.services.asset_price_provider import get_price_series
from app.services.fred import FredClient
from app.services.macro_cache import get_series

log = logging.getLogger(__name__)
fred = FredClient(api_key=settings.FRED_API_KEY)

CACHE_TTL_S = 3600
_cache: dict[str, tuple[float, dict]] = {}

STATS_START = "1950-01-01"
GROWTH_WEIGHTS = {"mfg": 0.5, "svc": 0.5}   # growth momentum once ISM Services has history
TRAIL_MONTHS = 12
SPARK_YEARS = 2

FRED_SERIES = ["CPIAUCSL", "CPILFESL", "PPIACO", "UNRATE", "PAYEMS", "ICSA", "PERMIT", "GDPC1", "DGS10", "DGS2", "FEDFUNDS"]
CACHED_SERIES = ["UMCSENT", "NFIB_OPT_INDEX"]  # kept up to date by their own refresh jobs, not plain FRED

REGIMES = {
    "goldilocks":  {"label": "Goldilocks",  "growth": "up",   "inflation": "down"},
    "reflation":   {"label": "Reflation",   "growth": "up",   "inflation": "up"},
    "stagflation": {"label": "Stagflation", "growth": "down", "inflation": "up"},
    "slowdown":    {"label": "Slowdown",    "growth": "down", "inflation": "down"},
}


# ── Series helpers ─────────────────────────────────────────────────────────────

def _series(raw: dict) -> pd.Series:
    s = pd.Series(raw["values"], index=pd.to_datetime(raw["dates"]), dtype="float64").dropna().sort_index()
    return s[~s.index.duplicated(keep="last")]


def _monthly(s: pd.Series, how: str = "last") -> pd.Series:
    """One value per month, dated the 1st, on a complete month axis. A single missing month is
    interpolated (FRED leaves out months that were never published, e.g. CPI and unemployment
    for October 2025, US government shutdown), so 12-row YoY and 3/6-row windows compare the
    right months."""
    r = s.resample("MS")
    out = r.mean() if how == "mean" else r.last()
    return out.interpolate(limit=1, limit_area="inside").dropna()


def _yoy(s: pd.Series, periods: int = 12) -> pd.Series:
    return (s.pct_change(periods, fill_method=None) * 100).dropna()


def _at(s: pd.Series, when: pd.Timestamp):
    """Last value on or before `when` (None if there is none)."""
    s = s[s.index <= when]
    return float(s.iloc[-1]) if len(s) else None


def _change(s: pd.Series, months: int) -> float | None:
    if s.empty:
        return None
    before = _at(s, s.index[-1] - pd.DateOffset(months=months))
    return None if before is None else float(s.iloc[-1]) - before


# ── Signal rules ───────────────────────────────────────────────────────────────

def _level_and_direction(neutral: float, higher_is_better: bool = True):
    """+1 above the neutral line and not falling, -1 below it and falling, else 0."""
    def rule(s: pd.Series) -> int:
        v, ch = float(s.iloc[-1]), _change(s, 3) or 0.0
        if not higher_is_better:
            v, ch, n = -v, -ch, -neutral
        else:
            n = neutral
        if v > n and ch >= 0:
            return 1
        if v < n and ch < 0:
            return -1
        return 0
    return rule


def _bands(good_below: float | None = None, bad_above: float | None = None,
           good_above: float | None = None, bad_below: float | None = None):
    def rule(s: pd.Series) -> int:
        v = float(s.iloc[-1])
        if good_below is not None and v < good_below: return 1
        if good_above is not None and v > good_above: return 1
        if bad_above is not None and v > bad_above: return -1
        if bad_below is not None and v < bad_below: return -1
        return 0
    return rule


def _inflation_rule(s: pd.Series) -> int:
    v, ch = float(s.iloc[-1]), _change(s, 3) or 0.0
    if v <= 2.5 and ch <= 0:
        return 1
    if v > 3.5 or ch > 0.3:
        return -1
    return 0


def _direction(threshold: float, higher_is_better: bool):
    def rule(s: pd.Series) -> int:
        ch = _change(s, 3) or 0.0
        if not higher_is_better:
            ch = -ch
        return 1 if ch > threshold else -1 if ch < -threshold else 0
    return rule


def _vs_median(s: pd.Series) -> int:
    return _level_and_direction(float(s.median()))(s)


# ── Indicators ─────────────────────────────────────────────────────────────────

@dataclass
class Indicator:
    key: str
    pillar: str
    label: str
    href: str | None
    unit: str
    decimals: int
    build: Callable[[dict], pd.Series]          # data → the series that is shown and judged
    signal: Callable[[pd.Series, dict], int]     # (series, data) → +1 / 0 / -1
    rule: str


def _sig(fn):
    return lambda s, d: fn(s)


def _sahm_signal(s: pd.Series, d: dict) -> int:
    three = s.rolling(3).mean().dropna()
    gap = float(three.iloc[-1] - three.iloc[-12:].min())
    return 1 if gap < 0.3 else -1 if gap >= 0.5 else 0


def _fed_signal(s: pd.Series, d: dict) -> int:
    ch6 = _change(s, 6) or 0.0
    return 1 if ch6 <= -0.25 else -1 if ch6 >= 0.25 else 0


def _claims_signal(s: pd.Series, d: dict) -> int:
    yoy = _yoy(s, 52)
    v = float(yoy.iloc[-1])
    return 1 if v < 5 else -1 if v > 15 else 0


def _ten_year_signal(s: pd.Series, d: dict) -> int:
    ch = _change(s, 3) or 0.0
    return -1 if ch > 0.5 else 1 if ch < -0.25 else 0


def _real_ff(d: dict) -> pd.Series:
    ff = _monthly(d["FEDFUNDS"])
    core = _yoy(_monthly(d["CPILFESL"]))
    both = pd.concat([ff, core], axis=1, join="inner").dropna()
    return both.iloc[:, 0] - both.iloc[:, 1]


INDICATORS = [
    # Growth
    Indicator("ism_mfg", "growth", "ISM Manufacturing PMI", "/macro/leading/ism-manufacturing", "", 1,
              lambda d: d["ism_mfg_pmi"], _sig(_level_and_direction(50)),
              "Supportive above 50 and not falling over 3 months; headwind below 50 and falling."),
    Indicator("ism_svc", "growth", "ISM Services PMI", "/macro/leading/ism-services", "", 1,
              lambda d: d["ism_svc_pmi"], _sig(_level_and_direction(50)),
              "Supportive above 50 and not falling over 3 months; headwind below 50 and falling."),
    Indicator("ism_new_orders", "growth", "ISM Manufacturing New Orders", "/macro/leading/ism-manufacturing", "", 1,
              lambda d: d["ism_mfg_new_orders"], _sig(_level_and_direction(50)),
              "Supportive above 50 and not falling over 3 months; headwind below 50 and falling."),
    Indicator("ism_svc_activity", "growth", "ISM Services Business Activity", "/macro/leading/ism-services", "", 1,
              lambda d: d["ism_svc_business_activity"], _sig(_level_and_direction(50)),
              "Supportive above 50 and not falling over 3 months; headwind below 50 and falling."),
    Indicator("permits", "growth", "Building Permits, YoY", "/macro/leading/building-permits", "%", 1,
              lambda d: _yoy(_monthly(d["PERMIT"])), _sig(_level_and_direction(0)),
              "Supportive when permits are above last year and the gap isn't shrinking; headwind below last year and falling."),
    Indicator("gdp", "growth", "Real GDP, YoY", "/macro/concurrent/gdp", "%", 1,
              lambda d: _yoy(d["GDPC1"], 4), _sig(_bands(good_above=2, bad_below=0.5)),
              "Supportive above 2 %, headwind below 0.5 %."),
    # Labor
    Indicator("unrate", "labor", "Unemployment Rate", None, "%", 1,
              lambda d: _monthly(d["UNRATE"]), _sahm_signal,
              "Sahm-style: 3-month average minus its low of the last 12 months. Supportive below 0.3 pp, headwind from 0.5 pp."),
    Indicator("payrolls", "labor", "Payrolls, 3M avg change", None, "k", 0,
              lambda d: d["PAYEMS"].diff().rolling(3).mean().dropna(), _sig(_bands(good_above=100, bad_below=0)),
              "Average monthly change in nonfarm payrolls over 3 months. Supportive above 100k, headwind below 0."),
    Indicator("claims", "labor", "Initial Claims, 4W avg", None, "k", 0,
              lambda d: (d["ICSA"].rolling(4).mean() / 1000).dropna(), _claims_signal,
              "Compared with the same week a year ago: supportive less than 5 % higher, headwind more than 15 % higher."),
    # Inflation (supportive = cooling)
    Indicator("cpi", "inflation", "CPI, YoY", "/macro/concurrent/cpi-ppi", "%", 1,
              lambda d: _yoy(_monthly(d["CPIAUCSL"])), _sig(_inflation_rule),
              "Supportive at or below 2.5 % and not rising over 3 months; headwind above 3.5 % or up more than 0.3 pp."),
    Indicator("core_cpi", "inflation", "Core CPI, YoY", "/macro/concurrent/cpi-ppi", "%", 1,
              lambda d: _yoy(_monthly(d["CPILFESL"])), _sig(_inflation_rule),
              "Supportive at or below 2.5 % and not rising over 3 months; headwind above 3.5 % or up more than 0.3 pp."),
    Indicator("ppi", "inflation", "PPI, YoY", "/macro/concurrent/cpi-ppi", "%", 1,
              lambda d: _yoy(_monthly(d["PPIACO"])), _sig(_direction(0.2, higher_is_better=False)),
              "Supportive when it fell more than 0.2 pp over 3 months, headwind when it rose more than 0.2 pp."),
    Indicator("ism_prices", "inflation", "ISM Manufacturing Prices", "/macro/leading/ism-manufacturing", "", 1,
              lambda d: d["ism_mfg_prices"], _sig(_bands(good_below=55, bad_above=60)),
              "Supportive below 55, headwind above 60."),
    Indicator("ism_svc_prices", "inflation", "ISM Services Prices", "/macro/leading/ism-services", "", 1,
              lambda d: d["ism_svc_prices"], _sig(_bands(good_below=58, bad_above=61)),
              "Supportive below 58, headwind above 61 — Services prices move in a narrower range than Manufacturing, so these bands cover about the same share of months as Manufacturing's 55 / 60."),
    Indicator("commodities", "inflation", "Commodities (GSCI), YoY", "/macro/leading/commodities", "%", 1,
              lambda d: _yoy(_monthly(d["gsci"])), _sig(_bands(good_below=0, bad_above=15)),
              "Broad commodity prices lead CPI by about 3 months. Supportive when lower than a year ago, headwind when more than 15 % higher."),
    # Sentiment
    Indicator("umich", "sentiment", "UMich Consumer Sentiment", "/macro/leading/consumer-confidence", "", 1,
              lambda d: d["UMCSENT"], _sig(_vs_median),
              "Supportive above its long-run median and not falling over 3 months; headwind below it and falling."),
    Indicator("nfib", "sentiment", "NFIB Small Business Optimism", "/macro/leading/nfib-optimism", "", 1,
              lambda d: d["NFIB_OPT_INDEX"], _sig(_vs_median),
              "Supportive above its long-run median and not falling over 3 months; headwind below it and falling."),
    # Rates & Liquidity
    Indicator("curve", "rates", "10Y − 2Y Treasury spread", None, "pp", 2,
              lambda d: (pd.concat([d["DGS10"], d["DGS2"]], axis=1, join="inner").dropna().pipe(lambda x: x.iloc[:, 0] - x.iloc[:, 1])),
              _sig(_bands(good_above=0.25, bad_below=-0.25)),
              "Supportive above +0.25 pp, headwind when inverted below −0.25 pp."),
    Indicator("fedfunds", "rates", "Fed Funds Rate", None, "%", 2,
              lambda d: d["FEDFUNDS"], _fed_signal,
              "Supportive when cut by 0.25 pp or more over 6 months, headwind when raised by 0.25 pp or more."),
    Indicator("real_ff", "rates", "Real Fed Funds (vs Core CPI)", None, "pp", 2,
              _real_ff, _sig(_bands(good_below=1, bad_above=2)),
              "Fed funds minus core CPI YoY. Supportive below 1 pp, headwind above 2 pp."),
    Indicator("ten_year", "rates", "10Y Treasury Yield", None, "%", 2,
              lambda d: d["DGS10"], _ten_year_signal,
              "Headwind when up more than 0.5 pp over 3 months, supportive when down more than 0.25 pp."),
]

PILLARS = [
    ("growth", "Growth"), ("labor", "Labor"), ("inflation", "Inflation"),
    ("sentiment", "Sentiment"), ("rates", "Rates & Liquidity"), ("market", "Market"),
]


# ── Loading ────────────────────────────────────────────────────────────────────

async def _load(db: Session) -> dict:
    data: dict = {}
    for sid in FRED_SERIES:
        data[sid] = _series(await get_series(db, fred, sid, ttl_hours=24))
    for sid in CACHED_SERIES:
        row = db.get(MacroCache, sid)
        data[sid] = _series({"dates": row.dates, "values": row.values}) if row else pd.Series(dtype="float64")

    def ism(model, column):
        rows = db.execute(select(model.date, column).where(column.isnot(None)).order_by(model.date)).all()
        return pd.Series([float(v) for _, v in rows], index=pd.to_datetime([d for d, _ in rows]), dtype="float64")

    data["ism_mfg_pmi"] = ism(IsmMfgReport, IsmMfgReport.pmi)
    data["ism_mfg_new_orders"] = ism(IsmMfgReport, IsmMfgReport.new_orders)
    data["ism_mfg_prices"] = ism(IsmMfgReport, IsmMfgReport.prices)
    data["ism_svc_pmi"] = ism(IsmSvcReport, IsmSvcReport.pmi)
    data["ism_svc_business_activity"] = ism(IsmSvcReport, IsmSvcReport.business_activity)
    data["ism_svc_prices"] = ism(IsmSvcReport, IsmSvcReport.prices)
    data["gsci"] = get_price_series(db, "stock", "^SPGSCI", "1984-01-01", align=False).dropna()  # daily, since 1984

    regime_rows = db.execute(select(MarketRegimeRow.date, MarketRegimeRow.regime, MarketRegimeRow.composite)
                             .where(MarketRegimeRow.composite.isnot(None)).order_by(MarketRegimeRow.date)).all()
    data["market_regime"] = regime_rows
    return data


# ── Building blocks ────────────────────────────────────────────────────────────

def _spark(s: pd.Series) -> dict:
    s = s[s.index >= s.index[-1] - pd.DateOffset(years=SPARK_YEARS)]
    if len(s) > 120:                         # daily/weekly data: one point per week is plenty
        s = s.resample("W").last().dropna()
    return {"dates": [d.strftime("%Y-%m-%d") for d in s.index], "values": [round(float(v), 4) for v in s]}


def _indicator_out(ind: Indicator, data: dict) -> dict | None:
    try:
        s = ind.build(data).dropna()
        if s.empty:
            return None
        signal = int(ind.signal(s, data))
    except Exception as e:  # one broken series shouldn't take the page down
        log.warning("macro barometer: %s failed: %s", ind.key, e)
        return None
    change = _change(s, 3)
    return {
        "key": ind.key, "label": ind.label, "href": ind.href, "unit": ind.unit, "decimals": ind.decimals,
        "value": round(float(s.iloc[-1]), 4), "as_of": s.index[-1].strftime("%Y-%m-%d"),
        "change_3m": None if change is None else round(change, 4),
        "signal": signal, "rule": ind.rule, "spark": _spark(s),
    }


def _market_indicator(rows) -> dict | None:
    if not rows:
        return None
    s = pd.Series([r.composite for r in rows], index=pd.to_datetime([r.date for r in rows]), dtype="float64")
    last = rows[-1]
    signal = {"up": 1, "down": -1}.get(last.regime, 0)
    change = _change(s, 3)
    return {
        "key": "market_regime", "label": "Market Regime (SPY)", "href": "/portfolio/market-regime", "unit": "", "decimals": 2,
        "value": round(float(last.composite), 4), "as_of": last.date.strftime("%Y-%m-%d"),
        "change_3m": None if change is None else round(change, 4), "signal": signal,
        "regime": last.regime,
        "rule": "The Market Regime composite (BMSB, breadth, VIX, credit) from −1 to +1: uptrend supportive, ranging neutral, downtrend headwind.",
        "spark": _spark(s),
    }


def _pillars(data: dict) -> list[dict]:
    by_pillar: dict[str, list] = {key: [] for key, _ in PILLARS}
    for ind in INDICATORS:
        out = _indicator_out(ind, data)
        if out:
            by_pillar[ind.pillar].append(out)
    market = _market_indicator(data["market_regime"])
    if market:
        by_pillar["market"].append(market)

    pillars = []
    for key, label in PILLARS:
        inds = by_pillar[key]
        score = sum(i["signal"] for i in inds) / len(inds) if inds else 0.0
        state = "tailwind" if score >= 0.34 else "headwind" if score <= -0.34 else "neutral"
        pillars.append({
            "key": key, "label": label, "state": state, "score": round(score, 3),
            "supportive": sum(1 for i in inds if i["signal"] > 0), "total": len(inds), "indicators": inds,
        })
    return pillars


def _regime_history(data: dict) -> pd.DataFrame:
    """Monthly growth/inflation momentum and the resulting regime, dated by data month."""
    def momentum(s: pd.Series) -> pd.Series:
        three = s.rolling(3).mean()
        return (three - three.shift(6)).dropna()

    mfg = momentum(_monthly(data["ism_mfg_pmi"]))
    svc = (momentum(_monthly(data["ism_svc_pmi"]))                          # Services PMI (2008–)
           .combine_first(momentum(_monthly(data["ism_svc_business_activity"])))  # its headline before
           .reindex(mfg.index))
    growth = mfg.where(svc.isna(), GROWTH_WEIGHTS["mfg"] * mfg + GROWTH_WEIGHTS["svc"] * svc)
    inflation = momentum(_yoy(_monthly(data["CPIAUCSL"])))
    df = pd.DataFrame({"growth": growth, "inflation": inflation}).dropna()

    def regime(row):
        if row.growth >= 0:
            return "reflation" if row.inflation > 0 else "goldilocks"
        return "stagflation" if row.inflation > 0 else "slowdown"
    df["regime"] = df.apply(regime, axis=1)
    return df


def _sp500(db: Session, history: pd.DataFrame) -> tuple[list[dict], dict]:
    close = get_price_series(db, "stock", "^GSPC", "1927-01-01", align=False).dropna()
    monthly = close.resample("ME").last()
    rets = monthly.pct_change().dropna()
    rets.index = rets.index.to_period("M").to_timestamp()          # month start, like the regimes
    # regime of data month m → S&P return of month m+2 (published during m+1)
    in_force = history["regime"].copy()
    in_force.index = in_force.index + pd.DateOffset(months=2)
    joined = pd.concat([rets.rename("ret"), in_force.rename("regime")], axis=1, join="inner").dropna()
    joined = joined[joined.index >= pd.Timestamp(STATS_START)]

    stats = []
    for key, meta in REGIMES.items():
        r = joined.loc[joined["regime"] == key, "ret"]
        stats.append({
            "key": key, "label": meta["label"], "months": int(len(r)),
            "annualized": round(float((1 + r.mean()) ** 12 - 1), 4) if len(r) else None,
            "up_share": round(float((r > 0).mean()), 4) if len(r) else None,
        })

    weekly = close.resample("W-FRI").last().dropna()
    weekly = weekly[weekly.index >= pd.Timestamp(STATS_START)]
    month_start = weekly.index.to_period("M").to_timestamp()
    regimes = in_force.reindex(month_start).tolist()
    chart = {
        "dates": [d.strftime("%Y-%m-%d") for d in weekly.index],
        "closes": [round(float(v), 2) for v in weekly],
        "regimes": [r if isinstance(r, str) else None for r in regimes],
    }
    return stats, chart


# ── Entry point ────────────────────────────────────────────────────────────────

async def get_barometer(db: Session) -> dict:
    hit = _cache.get("barometer")
    if hit and time.monotonic() - hit[0] < CACHE_TTL_S:
        return hit[1]

    data = await _load(db)
    history = _regime_history(data)
    stats, chart = _sp500(db, history)
    current = history.iloc[-1]
    trail = history.iloc[-TRAIL_MONTHS:]
    result = {
        "pillars": _pillars(data),
        "quadrant": {
            "current": {"month": history.index[-1].strftime("%Y-%m-%d"), "regime": current.regime,
                        "growth": round(float(current.growth), 3), "inflation": round(float(current.inflation), 3)},
            "trail": [{"month": d.strftime("%Y-%m-%d"), "growth": round(float(r.growth), 3),
                       "inflation": round(float(r.inflation), 3), "regime": r.regime} for d, r in trail.iterrows()],
        },
        "regimes": [{"key": k, "label": v["label"]} for k, v in REGIMES.items()],
        "regime_stats": stats,
        "stats_start": STATS_START,
        "sp500": chart,
    }
    _cache["barometer"] = (time.monotonic(), result)
    return result
