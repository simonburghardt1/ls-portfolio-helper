"""
What a typed ticker actually loads: the Yahoo symbol and the instrument's name, resolved the
same way services/basket.py's _download_close does (index alias → known crypto → the ticker
as typed → crypto retry). Shown under the ticker field, so "GOLD" reads "Gold.com, Inc." and
not the metal. Names are kept in memory for a day.
"""
import datetime
import threading

import yfinance as yf

from app.services.portfolio import is_known_crypto_symbol, resolve_crypto_ticker
from app.services.ticker_aliases import INDEX_NAMES, resolve_ticker

CACHE_TTL = datetime.timedelta(hours=24)
_cache: dict[str, tuple[datetime.datetime, dict]] = {}
_lock = threading.Lock()


def _name(symbol: str) -> tuple[str | None, str | None]:
    """(name, quoteType) from yfinance; (None, None) when Yahoo doesn't know the symbol."""
    try:
        info = yf.Ticker(symbol).info or {}
    except Exception:
        return None, None
    name = info.get("shortName") or info.get("longName")
    return name, info.get("quoteType")


def describe(ticker: str) -> dict:
    key = ticker.strip().upper()
    with _lock:
        hit = _cache.get(key)
        if hit and datetime.datetime.now() - hit[0] < CACHE_TTL:
            return hit[1]

    symbol, name, kind = key, None, None
    index = resolve_ticker(key)
    if index != key:
        symbol, name, kind = index, INDEX_NAMES.get(index), "INDEX"
    else:
        if is_known_crypto_symbol(key):
            crypto = resolve_crypto_ticker(key)
            if crypto:
                symbol = crypto
        name, kind = _name(symbol)
        if name is None and symbol == key:
            crypto = resolve_crypto_ticker(key)
            if crypto and crypto != key:
                symbol = crypto
                name, kind = _name(crypto)

    result = {"ticker": key, "symbol": symbol, "name": name, "type": kind}
    with _lock:
        _cache[key] = (datetime.datetime.now(), result)
    return result
