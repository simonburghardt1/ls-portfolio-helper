"""
Common names for the major US indices, so people can type "SPX" or "S&P 500" instead of
Yahoo's "^GSPC". Applied where prices are downloaded (services/basket.py), so every page
understands them.

Deliberately left out: names that are also real stock tickers (DOW = Dow Inc, COMP =
Compass), which would otherwise stop resolving to the stock.
"""
import re

_ALIASES = {
    "^GSPC": ["SPX", "GSPC", "SP500", "S&P500", "S&P", "SNP500", "SANDP500", "SP 500"],
    "^NDX": ["NDX", "NASDAQ100", "NAS100", "NQ100"],
    "^IXIC": ["IXIC", "NASDAQ", "NASDAQCOMPOSITE"],
    "^DJI": ["DJI", "DJIA", "DOWJONES", "DOWJONESINDUSTRIALAVERAGE"],
    "^RUT": ["RUT", "RUSSELL2000", "RUSSELL", "R2K"],
    "^VIX": ["VIX"],
}

_LOOKUP = {re.sub(r"[\s\-_.]", "", alias): target for target, aliases in _ALIASES.items() for alias in aliases}

# Display names of the indices, for headers
INDEX_NAMES = {"^GSPC": "S&P 500", "^NDX": "Nasdaq 100", "^IXIC": "Nasdaq Composite", "^DJI": "Dow Jones", "^RUT": "Russell 2000", "^VIX": "VIX"}


def resolve_ticker(ticker: str) -> str:
    """The Yahoo symbol for a typed name: "SPX", "s&p 500" → "^GSPC"; anything else unchanged."""
    if not ticker:
        return ticker
    key = re.sub(r"[\s\-_.]", "", ticker.strip().upper())
    return _LOOKUP.get(key, ticker)
