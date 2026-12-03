# Reedoh EA Trainer — MetaTrader 5 setup (Stage 3 + Stage 4)

This guide installs the **Reedoh EA** (`mt5/ReedohEA.mq5`) and connects it to your dashboard.
The EA never trades a strategy that is not **active and approved** in the dashboard, and it
refuses to trade if a stop-loss is not defined.

---

## 1. What you need

| Item | Notes |
| --- | --- |
| MetaTrader 5 (desktop) | Any broker build 3000+ |
| Volatility 75 Index symbol | Deriv / your broker's V75 symbol |
| Dashboard URL | e.g. `https://your-app.ap-jt.com` |
| EA token | Dashboard → **EA Settings** → copy token |

Demo first. Live money stays blocked until you deliberately enable it in **two** places.

---

## 2. Install the EA

1. In MT5 open **File → Open Data Folder**.
2. Copy `mt5/ReedohEA.mq5` into `MQL5/Experts/`.
3. In MT5 press **F4** (MetaEditor), open the file, press **F7** to compile.
   `0 errors` should appear at the bottom.
4. Back in MT5 open **Navigator → Expert Advisors → ReedohEA**.

## 3. Allow the dashboard URL (required)

MT5 blocks outbound HTTP until you allow it:

1. **Tools → Options → Expert Advisors**.
2. Tick **Allow WebRequest for listed URL**.
3. Add your dashboard base URL exactly, e.g. `https://your-app.ap-jt.com`
   (no trailing slash, no path).
4. OK.

If you skip this, the chart panel shows:
`MT5 blocked the request. Add … to Tools > Options …`

## 4. Attach and configure

1. Open a **Volatility 75 Index** chart, timeframe M15 (or the timeframe your strategy uses).
2. Drag **ReedohEA** onto the chart and tick **Allow Algo Trading**.
3. In the inputs tab:

| Input | Meaning |
| --- | --- |
| `InpDashboardUrl` | Your dashboard base URL |
| `InpEaToken` | Token from **EA Settings** (this is the only credential the EA needs) |
| `InpHeartbeatSeconds` | Plan refresh interval (default 15 s) |
| `InpAutoTrading` | EA master switch |
| `InpAllowLiveAccount` | Keep **false** until demo testing is done |
| `InpMagic` | Tags this EA's trades (default 750075) |
| `InpSlippagePoints` | Max slippage |
| `InpMaxSpreadPoints` | `0` = no spread filter |
| `InpStopLossPointsOverride` | `0` = use the strategy's stop-loss |
| `InpTakeProfitPointsOverride` | `0` = use the strategy's take-profit |
| `InpRiskPercentOverride` | `0` = use the strategy's risk % |
| `InpCloseAllOnDeinit` | Close this EA's trades when it is removed |

4. Also make sure the toolbar **Algo Trading** button is green.

## 5. What the chart panel tells you

```
REEDOH EA TRAINER
--------------------------------
Dashboard : CONNECTED
Account   : 12345678 (demo)  mode=demo
Strategy  : Reedoh Volatility Strategy v3
Signal    : BUY signal
Reason    : All entry conditions met - bullish setup.
Auto      : EA ON / dashboard ON
Direction : strategy both / dashboard both
Limits    : risk 1.00% | day loss 3.00% | trades/day 3 | open 0/1
Today     : 0 trades, realized 0.00
```

`Reason` always explains the decision: which conditions are still waiting, which limit stopped
the trade, or why the order was rejected by the broker.

A red **Close all trades** button sits in the top-left corner for manual exits.

---

## 6. How the dashboard and EA talk

The EA is a **client**. It polls two HTTPS endpoints with a shared token in the
`X-EA-Token` header. Your MT5 password is never sent to the dashboard.

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/ea/heartbeat` | Liveness + account type + symbol; returns auto-trading flag, mode, direction filter, risk limits |
| `GET` | `/api/ea/plan` | The **approved** strategy as executable conditions (or `reason` when there is none) |
| `POST` | `/api/ea/journal` | One row per open / close / rejected signal |

Every `/api/ea/*` request without a valid token is answered `401`.

### Plan response (abridged)

```json
{
  "ok": true,
  "autoTradingEnabled": true,
  "tradingMode": "demo",
  "allowedDirections": "both",
  "risk": { "riskPerTradePercent": 1, "maxDailyLossPercent": 3, "maxTradesPerDay": 3, "maxOpenPositions": 1 },
  "strategy": {
    "id": "str_…", "name": "Reedoh Volatility Strategy", "version": 3,
    "symbol": "Volatility 75 Index", "direction": "both", "approved": true,
    "entryConditions": [ { "left": "Close", "operator": "crosses_above", "right": "EMA(50)", "timeframe": "M15" } ],
    "exitConditions":  [ { "left": "Close", "operator": "crosses_below", "right": "EMA(50)", "timeframe": "M15" } ],
    "stopLoss":   { "mode": "atr",     "value": 1.5 },
    "takeProfit": { "mode": "points",  "value": 500 }
  },
  "reason": null
}
```

`strategy` is `null` with `"reason": "no_active_strategy"` or `"strategy_not_approved"` when
nothing may trade.

### Supported operands and operators

Operands (left/right): `Open`, `High`, `Low`, `Close`, `EMA(n)`, `SMA(n)`, `RSI(n)`, `ATR(n)`,
`MACD main`, `MACD signal`, `Bollinger upper`, `Bollinger middle`, `Bollinger lower`, or a plain number.

Operators: `crosses_above`, `crosses_below`, `greater_than`, `less_than`, `equals`,
`is_true`, `is_false`, `turns_up`, `turns_down`.

An operand the EA cannot resolve stops the trade and shows the reason — it never guesses.

---

## 7. How the EA decides

1. **Every 15 s** it refreshes the status and the plan.
2. **Every tick** it evaluates the approved entry conditions on **closed bars only**
   (shift 1 vs shift 2), so a signal cannot flicker on the forming bar.
3. All entry conditions must be true (AND). An exit condition that is already true cancels the setup.
4. Direction comes from the satisfied operators (up = buy, down = sell). If the rules point
   both ways the EA refuses and says so — set the strategy to buy-only or sell-only, or split it.
5. It then applies the gates below, in order.

### Gates (all must pass)

- EA `InpAutoTrading` **and** dashboard auto trading enabled
- Dashboard heartbeat fresh (not stale)
- Strategy active **and** approved
- Live mode requires dashboard live **and** `InpAllowLiveAccount`
- Real account requires `InpAllowLiveAccount`
- A stop-loss is defined (strategy or override)
- Open positions < `maxOpenPositions`
- Trades today < `maxTradesPerDay`
- Realized daily loss < `maxDailyLossPercent`
- Spread filter (if configured)
- One trade per signal bar per direction (no stacking the same signal)

Position size is derived from `riskPerTradePercent` of balance and the stop distance, then
rounded to the symbol's volume step and clamped to min/max.

---

## 8. Journal

Every open, close, SL/TP exit and broker rejection is posted to `/api/ea/journal` and also
appended to `ReedohEA-journal.csv` in the terminal's **Common** folder
(`File → Open Data Folder → Common`). That local copy is your backup if the dashboard is offline.

---

## 9. Troubleshooting

| Symptom | Fix |
| --- | --- |
| `MT5 blocked the request` | Add the URL in Tools → Options → Expert Advisors |
| `401` / token rejected | Regenerate/copy the token in **EA Settings** |
| `No active strategy` | Activate the strategy and approve its interpretation |
| `The active strategy has not been approved` | Run **Interpret my rules** then **Approve these rules** |
| `no stop-loss defined` | Add a stop-loss in the strategy editor |
| `Dashboard link is stale` | Check internet / dashboard URL; EA stays flat on purpose |
| `Real account detected` | Test on demo, then set `InpAllowLiveAccount=true` deliberately |
| No trades but signal shown | Check the `Reason` line — a risk limit or direction filter blocked it |

---

## 10. Backtesting in MT5 (Stage 5)

1. MT5 → **View → Strategy Tester** (Ctrl+R).
2. Expert: `ReedohEA`, Symbol: `Volatility 75 Index`, period from your strategy.
3. Tick **Every tick** for realistic intrabar fills.
4. **WebRequest does not run in the Strategy Tester.** The EA keeps working because it falls back
   to the plan it cached in its inputs — set `InpStopLossPointsOverride` / `InpTakeProfitPointsOverride`
   so risk is defined without the dashboard, and expect the panel to show `NOT CONNECTED`.
5. A profitable backtest is **not** a promise of future profit. Past performance never guarantees
   future results; test on demo before risking real money.
