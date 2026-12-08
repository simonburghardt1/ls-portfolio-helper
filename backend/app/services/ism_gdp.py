"""
ISM vs GDP — why the ISM matters: the PMI leads real GDP growth.

Quarterly average of the PMI against real GDP YoY (GDPC1), both dated at the quarter's start.
`gdp_next` is the GDP YoY of the following quarter, placed at the PMI's quarter, so the two lines
line up when the PMI leads by about 3 months. The correlations show the PMI against GDP YoY
0, 3, 6, 9 and 12 months later. Services: ISM introduced the Services PMI in 2008; before that the
headline was the Business Activity Index, used here where the PMI is missing (`fallback`).
"""
import pandas as pd
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.services.fred import FredClient
from app.services.macro_cache import get_series

fred = FredClient(api_key=settings.FRED_API_KEY)
LAG_QUARTERS = [0, 1, 2, 3, 4]


def _column(db: Session, model, column) -> pd.Series:
    rows = db.execute(select(model.date, column).where(column.isnot(None)).order_by(model.date)).all()
    return pd.Series([float(v) for _, v in rows], index=pd.to_datetime([d for d, _ in rows]), dtype="float64")


async def ism_vs_gdp(db: Session, model, fallback=None) -> dict:
    pmi = _column(db, model, model.pmi)
    if fallback is not None:
        pmi = pmi.combine_first(_column(db, model, fallback))
    pmi_q = pmi.resample("QS").mean().dropna()

    raw = await get_series(db, fred, "GDPC1", ttl_hours=24 * 32)
    gdp = pd.Series(raw["values"], index=pd.to_datetime(raw["dates"]), dtype="float64").dropna().sort_index()
    gdp_yoy = (gdp.pct_change(4, fill_method=None) * 100).dropna()

    both = pd.concat([pmi_q.rename("pmi"), gdp_yoy.rename("gdp")], axis=1)
    both = both[both.index >= pmi_q.index[0]]
    both["gdp_next"] = both["gdp"].shift(-1)
    both = both.dropna(subset=["pmi"])

    def r(lag: int) -> float | None:
        c = both["pmi"].corr(both["gdp"].shift(-lag))
        return None if pd.isna(c) else round(float(c), 3)

    clean = lambda s: [None if pd.isna(v) else round(float(v), 3) for v in s]
    return {
        "dates": [d.strftime("%Y-%m-%d") for d in both.index],
        "pmi": clean(both["pmi"]),
        "gdp_next": clean(both["gdp_next"]),
        "gdp_last_quarter": gdp_yoy.index[-1].strftime("%Y-%m-%d"),
        "correlations": [{"months": 3 * q, "corr": r(q)} for q in LAG_QUARTERS],
        "since": pmi_q.index[0].strftime("%Y-%m-%d"),
        "pmi_from": _column(db, model, model.pmi).index[0].strftime("%Y-%m-%d"),  # before: the fallback
    }
