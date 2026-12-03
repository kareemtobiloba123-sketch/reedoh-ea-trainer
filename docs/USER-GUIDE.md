# Reedoh EA Trainer — User Guide

A complete walkthrough of every part of the system: the dashboard, the strategy interpreter,
the MT5 Expert Advisor, testing, and the journal.

> **Read this first:** nothing in this system promises profit. A good backtest describes the past.
> The system defaults to demo trading and will not send a live order until you explicitly unlock it.

---

## Contents

1. [How the pieces fit together](#1-how-the-pieces-fit-together)
2. [Running the dashboard locally](#2-running-the-dashboard-locally)
3. [My Strategy — writing your rules](#3-my-strategy--writing-your-rules)
4. [The Strategy Interpreter](#4-the-strategy-interpreter)
5. [Approving and activating a strategy](#5-approving-and-activating-a-strategy)
6. [Installing the MT5 Expert Advisor](#6-installing-the-mt5-expert-advisor)
7. [Backtesting and demo trading](#7-backtesting-and-demo-trading)
8. [The trading journal](#8-the-trading-journal)
9. [Risk management](#9-risk-management)
10. [Safety rules the system enforces](#10-safety-rules-the-system-enforces)
11. [Troubleshooting](#11-troubleshooting)
12. [Test plan](#12-test-plan)

---

## 1. How the pieces fit together

```
   You  ──►  Dashboard (React)  ──►  API + storage (Node/Express, store.json)
                                        │
                          ┌─────────────┴──────────────┐
                          │  GET /api/ea/plan          │  X-EA-Token
                          │  POST /api/ea/journal      │  X-EA-Token
                          └─────────────┬──────────────┘
                                        │  HTTPS
                                 MT5 Expert Advisor (ReedohEA.mq5)
                                        │
                                  Broker terminal ──► Volatility 75 Index
```

- The **dashboard** is where you write, interpret, approve and activate strategies, and where you
  read results.
- The **EA** polls `/api/ea/plan` for the one active, approved strategy. It receives only
  *executable* conditions — never your raw prose.
- The **EA reports back** every open, close, rejection and error to `/api/ea/journal`, which feeds
  the journal and the performance dashboard.
- The two halves are separate programs. They share only the HTTP interface and a token. The
  dashboard never holds your MT5 login or password.

## 2. Running the dashboard locally

```bash
npm install
npm run dev        # client on http://localhost:5173, API on :3000
```

Production-style run:

```bash
npm run build      # builds the client into dist/
npm start          # serves dist/ + the API on port 3000 (PORT to override)
```

Data lives in `store.json` inside `DATA_DIR` (defaults to `./data`). Back that file up; it holds
your strategies and journal.

## 3. My Strategy — writing your rules

Open **My Strategies → New strategy**. You get one page with everything you need:

| Field | What it means |
| --- | --- |
| **Name** | Anything you recognise, e.g. `Reedoh Volatility Strategy`. |
| **Symbol** | Defaults to `Volatility 75 Index`. |
| **Direction** | Buy only, sell only, or both. The EA respects this. |
| **Timeframes** | The timeframes your rules read (M1 … W1). |
| **Indicators** | Free-text list, e.g. `EMA(50)`, `RSI(14)`, `ATR(14)`. |
| **Entry conditions** | One rule per row: left side, operator, right side, timeframe. |
| **Exit conditions** | Same shape as entries. |
| **Stop-loss** | Mode (`points`, `percent`, `atr`, `fixed price`) plus a value. |
| **Take-profit** | Same modes. |
| **Notes** | Anything you want to remember about the idea. |

You can also type your rules as plain English in the **rule text** boxes; the interpreter reads them
(section 4).

**Save** stores a draft. Saving never trades. Editing an already-approved strategy bumps its version
and **revokes approval** — a changed rule must be reviewed again.

## 4. The Strategy Interpreter

Press **Interpret my rules**. For every line you wrote, the interpreter returns one of:

| Verdict | Meaning |
| --- | --- |
| **Understood** | The rule maps to an executable condition, and you can see exactly how. |
| **Needs clarification** | The rule is missing something (which timeframe? which value?). It tells you what to add. |
| **Unsupported** | The idea cannot be expressed with the available indicators. It explains why and suggests a precise rewrite. |
| **Ignored** | Boilerplate such as "wait for my entry conditions" — no condition is invented for it. |

The panel shows the **interpreted logic** for each rule, e.g.

```
Close crosses above EMA(50)  (M15)
```

Contradictions are called out explicitly. For example, asking for a buy when `RSI(14) > 70` and also
`RSI(14) < 30` on the same timeframe is flagged as blocking — the EA would never fire.

The interpreter never fills a gap with a guess. A rule it cannot read stays a blocker until you fix
the wording.

## 5. Approving and activating a strategy

Trading requires three separate things, in order:

1. **Valid** — no blocking validation errors (missing stop-loss, empty conditions, contradictions).
2. **Approved** — you pressed *Approve these rules* after reading the interpretation. Approval is
   tied to the exact rule text; edit the text and approval is withdrawn.
3. **Active** — you pressed *Activate*. Only one strategy is active at a time.

The EA checks all three on every poll. If any is missing it receives no plan and records the reason
(`strategy_not_approved`, `no_active_strategy`) instead of trading.

## 6. Installing the MT5 Expert Advisor

Full details are in [`docs/MT5-SETUP.md`](./MT5-SETUP.md). Short version:

1. In MT5: **File → Open Data Folder → MQL5 → Experts**, copy `mt5/ReedohEA.mq5` there.
2. Open it in MetaEditor and press **F7** to compile.
3. In the dashboard, open **EA Settings**, copy your **EA token**, and paste it into the EA input
   `InpDashboardToken`. Also set `InpDashboardUrl` to your dashboard address.
4. Allow WebRequest for that address: **Tools → Options → Expert Advisors**.
5. Attach the EA to a **Volatility 75 Index** chart. Start on a **demo account**.
6. Check the chart comment and the **Experts** tab log: it should say it fetched a plan.

The EA panel on the chart shows: connection state, whether auto trading is on, the signal it sees,
and the exact reason it entered or stood aside.

## 7. Backtesting and demo trading

### Historical backtest (MT5 Strategy Tester)

1. **View → Strategy Tester**, select `ReedohEA`.
2. Symbol: your Volatility 75 Index instrument. Period: something you have *not* tuned on.
3. Set `InpReportSource = backtest` so these results never mix with demo or live numbers.
4. Run. Each trade is posted to the journal.

### Demo trading

Attach the EA to a demo account with `InpReportSource = demo`. Keep it running for a meaningful
sample; small samples say almost nothing.

### Performance dashboard

**Backtesting** page shows, computed only from real journal rows:

- closed trades, win rate, wins/losses/breakeven
- gross profit, gross loss, net profit, profit factor
- average win, average loss, expectancy per trade
- maximum drawdown, best and worst trade
- an equity curve of closed trades
- **version comparison** — each strategy version is scored separately
- **source breakdown** — backtest, demo and live results are never added together

Filter by strategy or by source. If the journal is empty, the page says so rather than drawing a
made-up curve. Profit factor shows `—` when there are no losing trades yet, because "infinite" is
not a useful claim.

## 8. The trading journal

Every row records: timestamp, symbol, direction, entry and exit price, stop-loss, take-profit,
strategy name and version, which entry conditions were satisfied, the exit reason, profit or loss,
the source (backtest/demo/live/manual), and any error or rejection note.

- **Search** across symbol, strategy, exit reason and notes.
- **Filter** by direction, outcome, strategy and source.
- **Export CSV** downloads exactly the rows matching your current filters.

Rejected signals are kept on purpose: knowing why the EA stood aside is as useful as knowing why it
traded.

## 9. Risk management

**Risk Management** holds the account-level limits the EA obeys:

| Setting | Effect |
| --- | --- |
| Risk per trade % | Position size is derived from this and the stop distance. |
| Max daily loss % | Trading stops for the day when hit. |
| Max trades per day | Hard cap on new entries per day. |
| Max open positions | Prevents stacking. |
| Trading mode | `demo` (default) or `live`. |

**Live mode is off by default and requires an explicit confirmation step.** While in demo mode the EA
refuses to place real orders.

The EA additionally refuses to trade when: the stop-loss is missing, the strategy is not active and
approved, a risk limit is reached, the same signal is already open, or the plan could not be fetched.

## 10. Safety rules the system enforces

1. No stop-loss → no trade.
2. Unapproved or inactive strategy → no plan, no trade.
3. Daily loss limit, trade cap and open-position cap are checked before every entry.
4. One trade per signal; no pyramiding from the same conditions.
5. Demo is the default; live requires explicit configuration.
6. Your MT5 password never touches the dashboard — only a scoped EA token does.
7. Nothing here bypasses broker rules or manipulates another application. It is a normal EA using
   standard order functions.

## 11. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| EA says `no_active_strategy` | Activate a strategy in **My Strategies**. |
| EA says `strategy_not_approved` | Press *Approve these rules* after interpreting. |
| EA says token rejected (401) | Token in the EA input does not match **EA Settings**. Regenerate and re-paste. |
| `WebRequest` error 4060 | Add the dashboard URL in **Tools → Options → Expert Advisors**. |
| Dashboard shows no results | Nothing has been reported yet. Run a backtest or demo session first. |
| Symbol not found | Use the exact Volatility 75 symbol name your broker uses (often `Volatility 75 Index`). |
| Journal empty after a test | Set `InpReportSource` and confirm the Experts log shows successful posts. |

## 12. Test plan

Automated (run with `npm test`, all 24 currently passing):

- **Strategy validation** — missing name/symbol, incomplete conditions, contradictory entries,
  stop-loss without a value, activation readiness.
- **Interpreter** — precise rule → executable condition; vague rule → clarification request;
  contradictions flagged; boilerplate not invented; unsupported concept explained; compound rules
  split with assumptions recorded; approval bound to exact text.
- **API gates** — trading needs interpretation *and* approval; an edit revokes approval; only one
  active strategy.
- **EA bridge** — plan endpoint rejects a missing/incorrect token; plan only exposes an active *and*
  approved strategy; journal rejects malformed rows and accepts valid ones.
- **Performance** — closed-trade statistics, profit factor `null` with no losses, empty journal
  returns zeros, versions and sources never mixed, filters honoured.

Manual, before any live consideration:

1. Create a strategy, interpret it, fix everything flagged, approve, activate.
2. Confirm the EA chart panel shows the plan and the current signal reason.
3. Run a Strategy Tester pass and confirm the journal fills with `backtest` rows.
4. Run a demo session and confirm `demo` rows appear separately.
5. Check the performance page matches the journal by hand for a few trades.
6. Only after that, consider enabling live — and start with the smallest size your broker allows.
