# forex-research-lab

An educational FX research dashboard for historical currency data, CSV cleaning, strategy backtesting with spread and slippage assumptions, performance analytics, and paper trading. Simulation only; no broker connections or live order execution.

A separate, local-first educational FX research dashboard inspired by the dashboard and research workflow of [Market LAB](https://github.com/heysanjeevv/market-lab). It is a new project; it does not modify or connect to the stock repository.

**Simulation only.** This project contains no broker connections, live quote feeds, order execution, deposits or withdrawals, leverage controls, or real-money trading signals. It is a research and paper-recording tool, not financial advice.

## Start locally

Requires Python 3.10 or newer. The app uses only the Python standard library.

```sh
python3 app.py
```

Open <http://127.0.0.1:8765>. Stop the server with `Ctrl+C`.

On Windows, run `run.bat` or start it from a terminal with `py app.py`.

## Project structure

```text
app.py                 Local HTTP server and JSON endpoints
forex/data.py          Historical data fetch, CSV import, cleaning, and cache
forex/analytics.py     Indicators, strategy rules, fills, costs, and metrics
forex/insights.py      Pair context, currency strength, and historical market board
forex/paper.py         Local simulated entry/exit ledger
web/index.html         Dashboard and research views
web/style.css          Responsive dark dashboard styling
web/app.js             Pair selection, charts, controls, and local API calls
data/                  Local cached bars and paper ledger (created at runtime)
```

## Research workflow

1. Start on the FX Board and load the eight core pairs or all 28 standard major/cross pairs. The currency map averages 20-day pair changes from real historical series; synthetic demo series are excluded from strength scores.
2. Open a pair in the Explorer. Review its daily or weekly candlesticks, EMA overlays, confirmed swing markers, pair convention note, trend backdrop, volatility, and recent range.
3. Use Replay to step through completed daily bars, including OHLC and daily change, without a live feed.
4. Inspect the data-cleaning report. Duplicate dates are removed, invalid OHLC rows are skipped, and long date gaps are flagged. Missing bars are never interpolated.
5. Experiment with EMA crossover, RSI reversion, or Donchian breakout rules. Adjust parameters, spread, and slippage; compare the three default rules side by side and review net pips, win rate, profit factor, drawdown, trade count, and the closed-trade equity path.
6. Record a simulated paper entry at the latest loaded historical close and close it at a later loaded bar. Records stay in the local `data/paper_ledger.json` file.

## Data and assumptions

- Public data requests use Yahoo Finance's historical chart endpoint for daily OHLC bars. History is cached in `data/bars/`; refresh it from the dashboard when you want to request updated history. The latest incomplete UTC daily candle is excluded.
- The standard pair universe includes seven USD majors and 21 widely followed crosses. The board loads history only when you request core pairs or the full universe; the pair selector can load an individual pair on demand.
- If the data provider is unavailable on first load, the dashboard uses visibly labeled synthetic demo bars so the interface remains explorable. These are **not market history** and should not be interpreted as market results. Refresh or import real data before studying performance.
- CSV import expects `date` (or `timestamp`), `open`, `high`, `low`, and `close` columns. `volume` is optional. Dates should be `YYYY-MM-DD`.
- Backtests act on a signal after a daily close and fill at the next daily open. The final open position is closed at the sample's final close. Spread is charged once per round trip; slippage is charged on both entry and exit. The starting spread assumptions vary by pair and are illustrative, editable estimates, not quotes from a broker. The model omits financing/swaps, commissions, and market impact beyond the slippage input.
- Paper records use a fixed 10,000-unit educational position, apply spread and slippage to both fills, and store quote-currency P&L for learning. There is no position sizing or leverage setting.
- Historical data can contain gaps or provider errors. Backtests can overfit and do not predict future results.

## Safety boundary

The server binds to `127.0.0.1` by default. It has endpoints only for historical bars, CSV import, backtest calculations, and the local paper ledger. No broker API keys, account details, order routes, or live execution code are included.

