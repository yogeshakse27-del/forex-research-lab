"""Transparent, bar-close FX experiments with costs charged on both sides."""

from __future__ import annotations

import math

from .data import pip_size


def _ema(values, period):
    alpha = 2 / (period + 1)
    out = [None] * len(values)
    if not values:
        return out
    cur = values[0]
    out[0] = cur
    for i in range(1, len(values)):
        cur = alpha * values[i] + (1 - alpha) * cur
        out[i] = cur
    return out


def _rsi(values, period=14):
    out = [None] * len(values)
    if len(values) <= period:
        return out
    gains = [max(0.0, values[i] - values[i - 1]) for i in range(1, period + 1)]
    losses = [max(0.0, values[i - 1] - values[i]) for i in range(1, period + 1)]
    avg_gain, avg_loss = sum(gains) / period, sum(losses) / period
    out[period] = 100 if avg_loss == 0 else 100 - 100 / (1 + avg_gain / avg_loss)
    for i in range(period + 1, len(values)):
        gain = max(0.0, values[i] - values[i - 1])
        loss = max(0.0, values[i - 1] - values[i])
        avg_gain = (avg_gain * (period - 1) + gain) / period
        avg_loss = (avg_loss * (period - 1) + loss) / period
        out[i] = 100 if avg_loss == 0 else 100 - 100 / (1 + avg_gain / avg_loss)
    return out


def _target_positions(bars, strategy, params):
    closes = [float(b["close"]) for b in bars]
    n = len(closes)
    desired = [0] * n
    if strategy == "ema_cross":
        fast = max(2, min(100, int(params.get("fast", 20))))
        slow = max(fast + 1, min(250, int(params.get("slow", 50))))
        f, s = _ema(closes, fast), _ema(closes, slow)
        for i in range(slow, n):
            desired[i] = 1 if f[i] > s[i] else -1 if f[i] < s[i] else 0
        label = f"EMA {fast}/{slow} cross"
        params = {"fast": fast, "slow": slow}
    elif strategy == "rsi_reversion":
        period = max(3, min(50, int(params.get("period", 14))))
        lower = max(5, min(45, int(params.get("lower", 30))))
        upper = max(55, min(95, int(params.get("upper", 70))))
        exit_level = max(lower + 1, min(upper - 1, int(params.get("exit", 50))))
        rsi = _rsi(closes, period)
        state = 0
        for i in range(period + 1, n):
            v = rsi[i]
            if v is None:
                desired[i] = state
                continue
            if state == 0:
                if v <= lower:
                    state = 1
                elif v >= upper:
                    state = -1
            elif state == 1 and v >= exit_level:
                state = 0
            elif state == -1 and v <= exit_level:
                state = 0
            desired[i] = state
        label = f"RSI {period} reversion ({lower}/{upper}, exit {exit_level})"
        params = {"period": period, "lower": lower, "upper": upper, "exit": exit_level}
    elif strategy == "donchian":
        entry = max(5, min(100, int(params.get("entry", 20))))
        exit_period = max(2, min(entry - 1, int(params.get("exit", 10))))
        state = 0
        for i in range(entry, n):
            prior = bars[max(0, i - entry):i]
            exit_prior = bars[max(0, i - exit_period):i]
            upper = max(float(b["high"]) for b in prior)
            lower = min(float(b["low"]) for b in prior)
            if state == 0:
                if closes[i] > upper:
                    state = 1
                elif closes[i] < lower:
                    state = -1
            elif state == 1 and closes[i] < min(float(b["low"]) for b in exit_prior):
                state = 0
            elif state == -1 and closes[i] > max(float(b["high"]) for b in exit_prior):
                state = 0
            desired[i] = state
        label = f"Donchian breakout {entry}/{exit_period}"
        params = {"entry": entry, "exit": exit_period}
    else:
        raise ValueError("Choose EMA cross, RSI reversion, or Donchian breakout.")
    return desired, label, params


def run_backtest(pair, bars, strategy="ema_cross", params=None, spread_pips=1.2, slippage_pips=0.2):
    if len(bars) < 40:
        raise ValueError("At least 40 clean daily bars are needed for a useful experiment.")
    pair, params = pair.upper(), dict(params or {})
    spread_pips = max(0.0, min(20.0, float(spread_pips)))
    slippage_pips = max(0.0, min(20.0, float(slippage_pips)))
    desired, label, used_params = _target_positions(bars, strategy, params)
    pip = pip_size(pair)
    costs = spread_pips + 2 * slippage_pips
    trades, position, entry = [], 0, None

    def close_trade(index, mid, forced=False):
        nonlocal position, entry
        if not entry or not position:
            return
        gross = position * (mid - entry["mid"]) / pip
        net = gross - costs
        trades.append({"side": "long" if position > 0 else "short", "entry_date": bars[entry["index"]]["date"],
                       "exit_date": bars[index]["date"], "entry": round(entry["mid"], 6), "exit": round(mid, 6),
                       "gross_pips": round(gross, 2), "cost_pips": round(costs, 2), "net_pips": round(net, 2),
                       "hold_days": max(1, (bars[index]["date"][:10] and _days_between(bars[entry["index"]]["date"], bars[index]["date"]))),
                       "closed_at_sample_end": bool(forced)})
        position, entry = 0, None

    for signal_i in range(0, len(bars) - 1):
        target = desired[signal_i]
        if target == position:
            continue
        fill_i = signal_i + 1
        fill = float(bars[fill_i]["open"])
        if position:
            close_trade(fill_i, fill)
        if target:
            position = target
            entry = {"index": fill_i, "mid": fill}
    if position:
        close_trade(len(bars) - 1, float(bars[-1]["close"]), forced=True)

    equity, curve, peak, max_dd = 0.0, [], 0.0, 0.0
    for t in trades:
        equity += t["net_pips"]
        peak = max(peak, equity)
        max_dd = max(max_dd, peak - equity)
        curve.append({"date": t["exit_date"], "equity_pips": round(equity, 2), "drawdown_pips": round(peak - equity, 2)})
    wins = [t["net_pips"] for t in trades if t["net_pips"] > 0]
    losses = [t["net_pips"] for t in trades if t["net_pips"] < 0]
    profit_factor = (sum(wins) / abs(sum(losses))) if losses else None
    metrics = {"trade_count": len(trades), "net_pips": round(sum(t["net_pips"] for t in trades), 2),
               "gross_pips": round(sum(t["gross_pips"] for t in trades), 2), "total_cost_pips": round(costs * len(trades), 2),
               "win_rate_pct": round(len(wins) / len(trades) * 100, 1) if trades else 0,
               "profit_factor": round(profit_factor, 2) if profit_factor is not None else None,
               "max_drawdown_pips": round(max_dd, 2),
               "average_trade_pips": round(sum(t["net_pips"] for t in trades) / len(trades), 2) if trades else 0,
               "average_hold_days": round(sum(t["hold_days"] for t in trades) / len(trades), 1) if trades else 0,
               "long_trades": sum(t["side"] == "long" for t in trades), "short_trades": sum(t["side"] == "short" for t in trades)}
    return {"pair": pair, "strategy": strategy, "strategy_label": label, "parameters": used_params,
            "assumptions": {"spread_pips": round(spread_pips, 2), "slippage_pips_per_side": round(slippage_pips, 2),
                            "total_cost_per_round_trip_pips": round(costs, 2), "fill_rule": "Signal at daily close; fill at next daily open; open position closed at final sample close."},
            "metrics": metrics, "trades": trades[-500:], "equity_curve": curve, "bars_tested": len(bars),
            "date_from": bars[0]["date"], "date_to": bars[-1]["date"],
            "notice": "Historical rule experiment for learning only. Backtests can overfit and do not predict future results."}


def _days_between(a, b):
    from datetime import date
    return (date.fromisoformat(b[:10]) - date.fromisoformat(a[:10])).days

