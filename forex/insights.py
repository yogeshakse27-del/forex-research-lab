"""Historical FX board, pair context, and chart layers; descriptive, never predictive."""

from __future__ import annotations

import math
from datetime import date

from . import data


def _pct(bars, period):
    if len(bars) <= period:
        return None
    old, new = float(bars[-period - 1]["close"]), float(bars[-1]["close"])
    return round((new / old - 1) * 100, 2) if old else None


def _ema(values, period):
    if not values:
        return []
    alpha, current, result = 2 / (period + 1), values[0], [values[0]]
    for value in values[1:]:
        current = alpha * value + (1 - alpha) * current
        result.append(current)
    return result


def pair_summary(pair, bars, source="", synthetic=False):
    pair = data.valid_pair(pair)
    if not bars:
        return {"pair": pair, "bars": 0, "source": source, "synthetic": synthetic}
    closes = [float(b["close"]) for b in bars]
    highs = [float(b["high"]) for b in bars]
    lows = [float(b["low"]) for b in bars]
    e20, e50 = _ema(closes, 20), _ema(closes, 50)
    returns = [(closes[i] / closes[i - 1] - 1) for i in range(1, len(closes)) if closes[i - 1]]
    vol = math.sqrt(sum((x - sum(returns) / len(returns)) ** 2 for x in returns) / len(returns)) * math.sqrt(252) * 100 if returns else None
    true_ranges = []
    for i in range(1, len(bars)):
        true_ranges.append(max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1])))
    atr = sum(true_ranges[-14:]) / len(true_ranges[-14:]) / data.pip_size(pair) if true_ranges else None
    trend = "Mixed"
    if len(closes) >= 50:
        if closes[-1] > e50[-1] and e20[-1] > e50[-1]:
            trend = "Upward backdrop"
        elif closes[-1] < e50[-1] and e20[-1] < e50[-1]:
            trend = "Downward backdrop"
    recent_high, recent_low = max(highs[-20:]), min(lows[-20:])
    last, prior = closes[-1], closes[-2] if len(closes) > 1 else None
    return {"pair": pair, "base": pair[:3], "quote": pair[3:], "last": round(last, 6),
            "date": bars[-1]["date"], "daily_pct": _pct(bars, 1), "weekly_pct": _pct(bars, 5),
            "monthly_pct": _pct(bars, 21), "bars": len(bars), "date_from": bars[0]["date"],
            "date_to": bars[-1]["date"], "trend": trend, "ema20": round(e20[-1], 6),
            "ema50": round(e50[-1], 6), "atr14_pips": round(atr, 1) if atr is not None else None,
            "annualized_volatility_pct": round(vol, 2) if vol is not None else None,
            "range20_high": round(recent_high, 6), "range20_low": round(recent_low, 6),
            "source": source, "synthetic": bool(synthetic)}


def board(datasets):
    rows = []
    for pair, ds in datasets.items():
        if ds.get("bars"):
            rows.append(pair_summary(pair, ds["bars"], ds.get("source", ""), ds.get("synthetic", False)))
    strength = {}
    for row in rows:
        if row["synthetic"]:
            continue
        move = row.get("monthly_pct")
        if move is None:
            continue
        for code, score in ((row["base"], move), (row["quote"], -move)):
            cur = strength.setdefault(code, {"currency": code, "name": data.CURRENCY_NAMES.get(code, code), "score_sum": 0.0, "pairs": 0})
            cur["score_sum"] += score
            cur["pairs"] += 1
    currencies = [{**v, "score_pct": round(v["score_sum"] / v["pairs"], 2)}
                  for v in strength.values() if v["pairs"]]
    currencies.sort(key=lambda c: c["score_pct"], reverse=True)
    movers = [r for r in rows if r.get("daily_pct") is not None and not r["synthetic"]]
    return {"pairs": sorted(rows, key=lambda r: (r.get("daily_pct") is None, -(r.get("daily_pct") or 0))),
            "currencies": currencies,
            "summary": {"loaded_pairs": len(rows), "historical_pairs": sum(not r["synthetic"] for r in rows),
                        "synthetic_pairs": sum(r["synthetic"] for r in rows),
                        "up_today": sum((r.get("daily_pct") or 0) > 0 for r in movers),
                        "down_today": sum((r.get("daily_pct") or 0) < 0 for r in movers),
                        "as_of": max((r["date"] for r in rows if r.get("date")), default=None)}}


def pair_note(pair, summary):
    pair = data.valid_pair(pair)
    base, quote = pair[:3], pair[3:]
    metrics = summary or {}
    return {"pair": pair, "name": f"{data.CURRENCY_NAMES.get(base, base)} / {data.CURRENCY_NAMES.get(quote, quote)}",
            "base": {"code": base, "name": data.CURRENCY_NAMES.get(base, base)},
            "quote": {"code": quote, "name": data.CURRENCY_NAMES.get(quote, quote)},
            "convention": f"One unit of {base} is quoted in {quote}. A rising pair means the base currency has strengthened relative to the quote over that period; it does not forecast the next move.",
            "context": "Exchange rates can respond to interest-rate expectations, inflation, employment, trade flows, and broad risk sentiment. These are general research topics, not current-event claims or trade recommendations.",
            "snapshot": metrics}


def chart_layers(bars):
    closes = [float(b["close"]) for b in bars]
    e20, e50 = _ema(closes, 20), _ema(closes, 50)
    swings = []
    radius = 3
    for i in range(radius, max(radius, len(bars) - radius)):
        around = bars[i - radius:i + radius + 1]
        high = float(bars[i]["high"])
        low = float(bars[i]["low"])
        if high == max(float(x["high"]) for x in around):
            swings.append({"index": i, "kind": "swing high", "price": high, "date": bars[i]["date"]})
        if low == min(float(x["low"]) for x in around):
            swings.append({"index": i, "kind": "swing low", "price": low, "date": bars[i]["date"]})
    return {"ema20": [round(x, 6) for x in e20], "ema50": [round(x, 6) for x in e50],
            "swings": swings[-80:]}


def weekly_bars(bars):
    weeks = {}
    for b in bars:
        d = date.fromisoformat(b["date"])
        key = (d.isocalendar().year, d.isocalendar().week)
        row = weeks.get(key)
        if row is None:
            weeks[key] = {"date": b["date"], "open": b["open"], "high": b["high"], "low": b["low"],
                          "close": b["close"], "volume": b.get("volume", 0)}
        else:
            row["high"] = max(row["high"], b["high"])
            row["low"] = min(row["low"], b["low"])
            row["close"] = b["close"]
            row["volume"] += b.get("volume", 0)
    return list(weeks.values())

