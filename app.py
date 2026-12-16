"""Forex Research Lab — a local, educational FX dashboard with simulation only."""

from __future__ import annotations

import json
import mimetypes
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from forex import analytics, data, paper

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
                                   "illustrative_spreads_pips": data.ILLUSTRATIVE_SPREAD_PIPS})
            if parsed.path == "/api/bars":
                pair = query.get("pair", ["EURUSD"])[0]
                ds = get_pair(pair)
                return self._json({k: v for k, v in ds.items() if k != "fetch_note"} | ({"fetch_note": ds["fetch_note"]} if ds.get("fetch_note") else {}))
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

