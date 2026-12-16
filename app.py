"""Forex Research Lab — a local, educational FX dashboard with simulation only."""

from __future__ import annotations

import json
import mimetypes
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from forex import analytics, data, insights, paper

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
PORT = int(os.environ.get("FOREX_LAB_PORT", "8765"))
_CACHE = {}


def get_pair(pair, refresh=False):
    pair = data.valid_pair(pair)
    if not refresh and pair in _CACHE:
        return _CACHE[pair]
    dataset = data.load_pair(pair, refresh=refresh)
    _CACHE[pair] = dataset
    return dataset


def cached_datasets():
    datasets = {}
    for pair in data.PAIRS:
        if pair in _CACHE:
            datasets[pair] = _CACHE[pair]
            continue
        cached = data.read_cached(pair)
        if cached:
            _CACHE[pair] = cached
            datasets[pair] = cached
    return datasets


class Handler(BaseHTTPRequestHandler):
    server_version = "ForexResearchLab/1.0"

    def log_message(self, fmt, *args):
        print("[Forex Lab] " + (fmt % args))

    def _json(self, obj, status=200):
        body = json.dumps(obj, separators=(",", ":"), allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = min(int(self.headers.get("Content-Length", "0")), 8_000_000)
        raw = self.rfile.read(length).decode("utf-8")
        return json.loads(raw or "{}")

    def _error(self, message, status=400):
        self._json({"error": str(message)}, status)

    def do_GET(self):
        parsed = urlparse(self.path)
        query = parse_qs(parsed.query)
        try:
            if parsed.path == "/api/status":
                cached_pairs = sorted(set(_CACHE) | {p.stem for p in data.BARS_DIR.glob("*.csv")} if data.BARS_DIR.exists() else set(_CACHE))
                return self._json({"app": "Forex Research Lab", "mode": "historical and simulation only", "pairs": data.PAIRS,
                                   "cached_pairs": cached_pairs, "broker_connections": False, "live_execution": False})
            if parsed.path == "/api/pairs":
                return self._json({"pairs": data.PAIRS, "pip_sizes": {p: data.pip_size(p) for p in data.PAIRS},
                                   "pair_names": {p: f"{data.CURRENCY_NAMES[p[:3]]} / {data.CURRENCY_NAMES[p[3:]]}" for p in data.PAIRS},
                                   "core_pairs": data.CORE_PAIRS,
                                   "currencies": data.CURRENCY_NAMES,
                                   "illustrative_spreads_pips": data.ILLUSTRATIVE_SPREAD_PIPS})
            if parsed.path == "/api/board":
                return self._json(insights.board(cached_datasets()))
            if parsed.path == "/api/bars":
                pair = query.get("pair", ["EURUSD"])[0]
                ds = get_pair(pair)
                summary = insights.pair_summary(pair, ds["bars"], ds["source"], ds.get("synthetic", False))
                note = insights.pair_note(pair, summary)
                return self._json({k: v for k, v in ds.items() if k != "fetch_note"} |
                                   {"summary": summary, "note": note, "layers": insights.chart_layers(ds["bars"])} |
                                   ({"fetch_note": ds["fetch_note"]} if ds.get("fetch_note") else {}))
            if parsed.path == "/api/replay":
                pair = data.valid_pair(query.get("pair", ["EURUSD"])[0])
                ds = get_pair(pair)
                bars = ds["bars"]
                if not bars:
                    return self._error("No bars are available for replay.")
                index = max(0, min(len(bars) - 1, int(query.get("index", [str(len(bars)-1)])[0])))
                return self._json({"pair": pair, "index": index, "total": len(bars), "bar": bars[index],
                                   "previous": bars[index - 1] if index else None,
                                   "next": bars[index + 1] if index + 1 < len(bars) else None,
                                   "source": ds["source"], "synthetic": bool(ds.get("synthetic"))})
            if parsed.path == "/api/paper":
                return self._json({"trades": paper.list_trades(), "fixed_units": paper.PAPER_UNITS})
            if parsed.path == "/":
                return self._static("index.html")
            if parsed.path.startswith("/web/"):
                return self._static(unquote(parsed.path[len("/web/"):]))
            return self._static(unquote(parsed.path.lstrip("/")))
        except Exception as e:
            return self._error(e, 502 if "historical" in str(e).lower() else 400)

    def _static(self, relative):
        allowed = {"index.html", "app.js", "style.css"}
        if relative not in allowed:
            self.send_error(404)
            return
        path = WEB / relative
        try:
            body = path.read_bytes()
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(str(path))[0] + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        parsed = urlparse(self.path)
        try:
            body = self._body()
            if parsed.path == "/api/refresh":
                pair = data.valid_pair(body.get("pair", "EURUSD"))
                ds = get_pair(pair, refresh=True)
                return self._json(ds)
            if parsed.path == "/api/board/load":
                requested = body.get("pairs") or data.CORE_PAIRS
                pairs = list(dict.fromkeys(data.valid_pair(p) for p in requested))
                if len(pairs) > len(data.PAIRS) or any(p not in data.PAIRS for p in pairs):
                    return self._error("Choose pairs from the built-in major/cross universe.")
                outcomes = {}
                with ThreadPoolExecutor(max_workers=3) as pool:
                    futures = {pool.submit(get_pair, pair): pair for pair in pairs}
                    for future in as_completed(futures):
                        pair = futures[future]
                        try:
                            ds = future.result()
                            outcomes[pair] = {"ok": True, "source": ds["source"], "bars": len(ds["bars"]),
                                              "synthetic": bool(ds.get("synthetic"))}
                        except Exception as e:
                            outcomes[pair] = {"ok": False, "error": str(e)}
                return self._json({"loaded": outcomes, "board": insights.board(cached_datasets())})
            if parsed.path == "/api/import":
                pair = data.valid_pair(body.get("pair", "EURUSD"))
                ds = data.import_csv(pair, body.get("csv", ""))
                _CACHE[pair] = ds
                return self._json(ds)
            if parsed.path == "/api/backtest":
                pair = data.valid_pair(body.get("pair", "EURUSD"))
                ds = get_pair(pair)
                result = analytics.run_backtest(pair, ds["bars"], body.get("strategy", "ema_cross"),
                                                body.get("parameters", {}), body.get("spread_pips", data.ILLUSTRATIVE_SPREAD_PIPS.get(pair, 1.5)),
                                                body.get("slippage_pips", 0.2))
                result["data_source"] = ds["source"]
                result["synthetic_data"] = bool(ds.get("synthetic"))
                return self._json(result)
            if parsed.path == "/api/compare":
                pair = data.valid_pair(body.get("pair", "EURUSD"))
                ds = get_pair(pair)
                spread = body.get("spread_pips", data.ILLUSTRATIVE_SPREAD_PIPS.get(pair, 2.5))
                slip = body.get("slippage_pips", 0.2)
                plans = [("ema_cross", {"fast": 20, "slow": 50}), ("rsi_reversion", {"period": 14, "lower": 30, "upper": 70, "exit": 50}),
                         ("donchian", {"entry": 20, "exit": 10})]
                comparisons = []
                for strategy, params in plans:
                    result = analytics.run_backtest(pair, ds["bars"], strategy, params, spread, slip)
                    comparisons.append({"strategy": result["strategy_label"], **result["metrics"]})
                return self._json({"pair": pair, "source": ds["source"], "synthetic": bool(ds.get("synthetic")),
                                   "comparisons": comparisons,
                                   "notice": "Side-by-side historical rule comparison after the same estimated costs; not a prediction."})
            if parsed.path == "/api/paper/open":
                pair = data.valid_pair(body.get("pair", "EURUSD"))
                ds = get_pair(pair)
                if not ds["bars"]:
                    return self._error("Load historical bars before recording a paper simulation.")
                trade = paper.open_trade(pair, body.get("side"), ds["bars"][-1], body.get("spread_pips", data.ILLUSTRATIVE_SPREAD_PIPS.get(pair, 1.5)),
                                         body.get("slippage_pips", 0.2), ds["source"])
                return self._json({"trade": trade, "trades": paper.list_trades()})
            if parsed.path == "/api/paper/close":
                trade_id = str(body.get("id", ""))
                trade = next((t for t in paper.list_trades() if t["id"] == trade_id and t["status"] == "open"), None)
                if not trade:
                    return self._error("Open paper record not found.")
                ds = get_pair(trade["pair"])
                closed = paper.close_trade(trade_id, ds["bars"][-1])
                return self._json({"trade": closed, "trades": paper.list_trades()})
            return self._error("Unknown local research endpoint.", 404)
        except Exception as e:
            return self._error(e)


def main():
    print("Forex Research Lab is running at http://127.0.0.1:%s" % PORT)
    print("Historical research and local paper simulation only. No broker or order execution endpoints are available.")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\nForex Research Lab stopped.")


if __name__ == "__main__":
    main()

