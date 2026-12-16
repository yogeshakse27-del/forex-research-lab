"""Historical FX data loading, normalization, cleaning, and local caching."""

from __future__ import annotations

import csv
import io
import json
import math
import random
import re
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
BARS_DIR = DATA_DIR / "bars"
PAIRS = ["EURUSD", "GBPUSD", "AUDUSD", "NZDUSD", "USDJPY", "USDCAD", "USDCHF",
         "EURGBP", "EURJPY", "EURCHF", "EURCAD", "EURAUD", "EURNZD",
         "GBPJPY", "GBPCHF", "GBPCAD", "GBPAUD", "GBPNZD",
         "AUDJPY", "AUDCHF", "AUDCAD", "AUDNZD",
         "CADJPY", "CADCHF", "CHFJPY", "NZDJPY", "NZDCHF", "NZDCAD"]
CURRENCY_NAMES = {"USD": "US dollar", "EUR": "Euro", "GBP": "Pound sterling", "JPY": "Japanese yen",
                  "CHF": "Swiss franc", "CAD": "Canadian dollar", "AUD": "Australian dollar", "NZD": "New Zealand dollar"}
YAHOO_SYMBOLS = {p: p + "=X" for p in PAIRS}
_CORE_SPREADS = {"EURUSD": 1.2, "GBPUSD": 1.6, "AUDUSD": 1.5, "NZDUSD": 2.0,
                 "USDJPY": 1.3, "USDCAD": 1.8, "USDCHF": 1.8, "EURJPY": 2.0}
CORE_PAIRS = list(_CORE_SPREADS)
ILLUSTRATIVE_SPREAD_PIPS = {p: _CORE_SPREADS.get(p, 2.5) for p in PAIRS}


def valid_pair(pair: str) -> str:
    pair = re.sub(r"[^A-Za-z]", "", (pair or "")).upper()
    if len(pair) != 6:
        raise ValueError("Currency pairs must use six letters, such as EURUSD.")
    return pair


def pip_size(pair: str) -> float:
    return 0.01 if valid_pair(pair).endswith("JPY") else 0.0001


def _clean_rows(rows):
    by_date = {}
    duplicates = invalid = 0
    for raw in rows:
        try:
            day = raw.get("date") or raw.get("timestamp")
            if isinstance(day, (int, float)):
                day = datetime.fromtimestamp(day, timezone.utc).date().isoformat()
            else:
                day = str(day).strip()[:10]
                date.fromisoformat(day)
            o, h, l, c = (float(raw[k]) for k in ("open", "high", "low", "close"))
            if not all(math.isfinite(v) and v > 0 for v in (o, h, l, c)):
                raise ValueError("non-positive or non-finite OHLC")
            if h < max(o, c, l) or l > min(o, c, h):
                raise ValueError("inconsistent OHLC range")
            vol = float(raw.get("volume") or 0)
            if not math.isfinite(vol) or vol < 0:
                vol = 0
            if day in by_date:
                duplicates += 1
            by_date[day] = {"date": day, "open": o, "high": h, "low": l, "close": c, "volume": vol}
        except (KeyError, TypeError, ValueError, OverflowError):
            invalid += 1
    bars = [by_date[k] for k in sorted(by_date)]
    gaps = []
    for a, b in zip(bars, bars[1:]):
        span = (date.fromisoformat(b["date"]) - date.fromisoformat(a["date"])).days
        if span > 7:
            gaps.append({"from": a["date"], "to": b["date"], "calendar_days": span})
    return bars, {"rows_kept": len(bars), "duplicates_removed": duplicates, "invalid_rows_skipped": invalid,
                  "long_gaps_flagged": len(gaps), "gaps": gaps[:20]}


def _cache_path(pair):
    return BARS_DIR / f"{valid_pair(pair)}.csv"


def read_cached(pair):
    path = _cache_path(pair)
    if not path.exists():
        return None
    with path.open(newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    bars, quality = _clean_rows(rows)
    return {"pair": valid_pair(pair), "bars": bars, "quality": quality, "source": "Local CSV cache",
            "updated_at": datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat(), "synthetic": False}


def save_bars(pair, bars, source, quality=None, synthetic=False):
    pair = valid_pair(pair)
    clean, report = _clean_rows(bars)
    if not clean:
        raise ValueError("No valid OHLC bars were found.")
    BARS_DIR.mkdir(parents=True, exist_ok=True)
    path = _cache_path(pair)
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=["date", "open", "high", "low", "close", "volume"])
        w.writeheader()
        w.writerows(clean)
    if quality:
        report = {**report, **quality}
    return {"pair": pair, "bars": clean, "quality": report, "source": source,
            "updated_at": datetime.now(timezone.utc).isoformat(), "synthetic": synthetic}


def fetch_yahoo(pair, years=5):
    pair = valid_pair(pair)
    symbol = YAHOO_SYMBOLS.get(pair)
    if not symbol:
        raise ValueError("Public data fetch is available for the built-in pairs. Import a CSV for another pair.")
    now = int(time.time())
    start = int((datetime.now(timezone.utc) - timedelta(days=365 * years + 10)).timestamp())
    params = urllib.parse.urlencode({"period1": start, "period2": now, "interval": "1d", "events": "history"})
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbol, safe='=')}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; ForexResearchLab/1.0)"})
    with urllib.request.urlopen(req, timeout=25) as response:
        payload = json.loads(response.read().decode("utf-8"))
    result = (payload.get("chart", {}).get("result") or [None])[0]
    if not result:
        error = payload.get("chart", {}).get("error") or {}
        raise ValueError(error.get("description") or "The historical data provider returned no bars.")
    quote = result["indicators"]["quote"][0]
    rows = []
    today_utc = datetime.now(timezone.utc).date()
    for i, stamp in enumerate(result.get("timestamp") or []):
        try:
            bar_day = datetime.fromtimestamp(stamp, timezone.utc).date()
            if bar_day >= today_utc:
                continue  # exclude a possibly incomplete current daily candle
            rows.append({"date": bar_day.isoformat(),
                         **{k: quote[k][i] for k in ("open", "high", "low", "close")},
                         "volume": (quote.get("volume") or [0] * (i + 1))[i] or 0})
        except (IndexError, TypeError):
            continue
    return save_bars(pair, rows, "Yahoo Finance historical daily bars")


def import_csv(pair, text):
    pair = valid_pair(pair)
    try:
        reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
        if not reader.fieldnames:
            raise ValueError("The CSV has no header row.")
        columns = {re.sub(r"[^a-z]", "", c.lower()): c for c in reader.fieldnames}
        date_col = columns.get("date") or columns.get("timestamp") or columns.get("datetime")
        required = {k: columns.get(k) for k in ("open", "high", "low", "close")}
        if not date_col or any(not v for v in required.values()):
            raise ValueError("CSV needs date (or timestamp), open, high, low, and close columns.")
        volume_col = columns.get("volume")
        rows = []
        for r in reader:
            row = {"date": r.get(date_col)}
            row.update({k: r.get(col) for k, col in required.items()})
            row["volume"] = r.get(volume_col, 0) if volume_col else 0
            rows.append(row)
    except csv.Error as e:
        raise ValueError(f"Could not read CSV: {e}") from e
    clean, quality = _clean_rows(rows)
    return save_bars(pair, clean, "User-imported CSV", quality)


def demo_bars(pair, count=420):
    """Clearly labeled deterministic demo bars for an offline first run; not market history."""
    pair = valid_pair(pair)
    seed = sum((i + 1) * ord(c) for i, c in enumerate(pair))
    rng = random.Random(seed)
    demo_prices = {"EURUSD": 1.08, "GBPUSD": 1.27, "AUDUSD": 0.66, "NZDUSD": 0.61,
                   "USDJPY": 148.0, "USDCAD": 1.36, "USDCHF": 0.89, "EURGBP": 0.85,
                   "EURJPY": 160.0, "EURCHF": 0.95, "EURCAD": 1.47, "EURAUD": 1.63,
                   "EURNZD": 1.80, "GBPJPY": 188.0, "GBPCHF": 1.12, "GBPCAD": 1.73,
                   "GBPAUD": 1.92, "GBPNZD": 2.12, "AUDJPY": 99.0, "AUDCHF": 0.58,
                   "AUDCAD": 0.90, "AUDNZD": 1.08, "CADJPY": 109.0, "CADCHF": 0.65,
                   "CHFJPY": 175.0, "NZDJPY": 90.0, "NZDCHF": 0.55, "NZDCAD": 0.84}
    price = demo_prices.get(pair, 1.08)
    bars = []
    day = date.today() - timedelta(days=count * 1.45)
    while len(bars) < count:
        day += timedelta(days=1)
        if day.weekday() >= 5:
            continue
        drift = math.sin(len(bars) / 27) * pip_size(pair) * 0.9
        scale = pip_size(pair) * (8 if pair.endswith("JPY") else 0.8)
        o = price
        c = max(pip_size(pair), o + drift + rng.gauss(0, scale))
        h = max(o, c) + abs(rng.gauss(0, scale * 0.55))
        l = max(pip_size(pair), min(o, c) - abs(rng.gauss(0, scale * 0.55)))
        bars.append({"date": day.isoformat(), "open": o, "high": h, "low": l, "close": c, "volume": 0})
        price = c
    _, quality = _clean_rows(bars)
    return {"pair": pair, "bars": bars, "quality": quality, "source": "Synthetic demo data — not historical market data",
            "updated_at": None, "synthetic": True}


def load_pair(pair, refresh=False):
    pair = valid_pair(pair)
    if not refresh:
        cached = read_cached(pair)
        if cached:
            return cached
    try:
        return fetch_yahoo(pair)
    except Exception as e:
        if not refresh:
            demo = demo_bars(pair)
            demo["fetch_note"] = str(e)
            return demo
        raise ValueError(f"Historical refresh failed: {e}") from e

