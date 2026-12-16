"""A local simulation ledger. This module has no networking or broker integration."""

from __future__ import annotations

import json
import secrets
from datetime import datetime, timezone

from .data import DATA_DIR, pip_size, valid_pair

LEDGER = DATA_DIR / "paper_ledger.json"
PAPER_UNITS = 10_000  # fixed educational unit; there is no leverage or order-size control


def _read():
    try:
        return json.loads(LEDGER.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []


def _write(rows):
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    LEDGER.write_text(json.dumps(rows, indent=2), encoding="utf-8")


def list_trades():
    return sorted(_read(), key=lambda t: t["opened_at"], reverse=True)


def open_trade(pair, side, bar, spread_pips=1.2, slippage_pips=0.2, source=""):
    pair, side = valid_pair(pair), (side or "").lower()
    if side not in ("long", "short"):
        raise ValueError("Paper side must be long or short.")
    spread_pips, slippage_pips = max(0.0, float(spread_pips)), max(0.0, float(slippage_pips))
    pip, mid = pip_size(pair), float(bar["close"])
    half_cost = (spread_pips / 2 + slippage_pips) * pip
    fill = mid + half_cost if side == "long" else mid - half_cost
    rows = _read()
    trade = {"id": secrets.token_hex(5), "pair": pair, "side": side, "units": PAPER_UNITS,
             "entry_mid": mid, "entry_fill": fill, "entry_date": bar["date"],
             "spread_pips": float(spread_pips), "slippage_pips_per_side": float(slippage_pips),
             "source": source, "opened_at": datetime.now(timezone.utc).isoformat(), "status": "open",
             "exit_mid": None, "exit_fill": None, "exit_date": None, "net_pips": None, "quote_pnl": None}
    rows.append(trade)
    _write(rows)
    return trade


def close_trade(trade_id, bar):
    rows = _read()
    trade = next((t for t in rows if t["id"] == trade_id and t["status"] == "open"), None)
    if not trade:
        raise ValueError("Open paper record not found.")
    pair, direction = trade["pair"], (1 if trade["side"] == "long" else -1)
    pip, mid = pip_size(pair), float(bar["close"])
    exit_cost = (trade["spread_pips"] / 2 + trade["slippage_pips_per_side"]) * pip
    fill = mid - exit_cost if direction > 0 else mid + exit_cost
    net_pips = direction * (fill - trade["entry_fill"]) / pip
    trade.update({"exit_mid": mid, "exit_fill": fill, "exit_date": bar["date"], "closed_at": datetime.now(timezone.utc).isoformat(),
                  "net_pips": round(net_pips, 2), "quote_pnl": round(net_pips * pip * trade["units"], 2), "status": "closed"})
    _write(rows)
    return trade

