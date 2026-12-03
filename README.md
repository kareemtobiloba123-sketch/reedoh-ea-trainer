# Reedoh EA Trainer

A personal, beginner-friendly trading system with two halves:

1. **A strategy training dashboard** (this repository) — where you write, save, review, approve and test your trading rules in plain English.
2. **A MetaTrader 5 Expert Advisor** — the only component that talks to your broker and places orders.

> **All six stages are built.** The dashboard, the strategy interpreter, the MQL5 EA, the token-protected EA link, the performance dashboard and the journal are in place.
> Start with [`docs/USER-GUIDE.md`](./docs/USER-GUIDE.md); MT5 installation is in [`docs/MT5-SETUP.md`](./docs/MT5-SETUP.md).

---

## 1. Architecture

```
┌────────────────────────────┐       HTTPS + JSON        ┌──────────────────────────┐
│  Dashboard (React + TS)    │  ────────────────────────► │  API server (Node/Expr.) │
│  client/ → dist/           │  ◄─────────────────────── │  server/                 │
└────────────────────────────┘    strategies, settings    └───────────┬──────────────┘
                                                                       │
                                                        ┌──────────────▼──────────────┐
                                                        │ JSON store (data/store.json)│
                                                        └──────────────▲──────────────┘
                                                                       │  X-EA-Token
                                                        ┌──────────────┴──────────────┐
                                                        │  MT5 Expert Advisor (MQL5)  │
                                                        │  Volatility 75 Index        │
                                                        └──────────────┬──────────────┘
                                                                       │
                                                        ┌──────────────▼──────────────┐
                                                        │  MetaTrader 5 terminal      │
                                                        │  demo or live account       │
                                                        └─────────────────────────────┘
```

**Who talks to whom**

| From | To | What | Auth |
|---|---|---|---|
| Dashboard | API | Read/write strategies, interpretation, settings, journal, performance | Same-origin session (no MT5 credentials) |
| EA | API | Fetch the approved active plan, report every trade | `X-EA-Token` header |
| EA | MT5 terminal | Orders, prices, account info | MT5 terminal login (never leaves your machine) |
| API | EA | Risk limits, direction filter, auto-trading flag | Returned in the plan response |

**Deliberate boundaries**

- The dashboard **never** stores or requests your MT5 password or broker login. Only the EA, running inside your own terminal, has that.
- The API never places orders and never connects to a broker. It is a rule store and a settings board.
- A strategy is sent to the EA **only** when it is both `active` and `approved`. Approval comes from the interpreter, not from the editor.
- The EA defaults to **demo only**. Live trading needs an explicit confirmation in Demo Trading *and* a live account inside MT5.

---

## 2. Technology

| Layer | Choice | Why |
|---|---|---|
| Dashboard | React 19 + TypeScript + Vite | Typed strategy model, instant dev reload, one static build |
| API | Node 20 + Express 5 (ESM) | One process serves the built dashboard and the API on `PORT` |
| Storage | JSON document store with atomic writes | Zero setup for a personal tool; isolated behind `server/store.js` so it can become SQLite later |
| Tests | `node --test` (built in) | No extra test framework to maintain |
| EA | MQL5 | Required by MetaTrader 5 |

---

## 3. Run it

```bash
# 1. Install dependencies
npm install

# 2. Development: API on :3000, dashboard on :5173 with /api proxied
npm run dev
#    → open http://localhost:5173

# 3. Production-style run (single server)
npm run build
npm start
#    → open http://localhost:3000
```

Useful checks:

```bash
npm run typecheck   # TypeScript, no emit
npm test            # 24 tests: validation, interpreter, EA bridge, performance
```

**Environment**

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | Port the server listens on (`0.0.0.0`) |
| `DATA_DIR` | `./data` | Where `store.json` is written |

Your data lives in `data/store.json` (git-ignored). Delete that file to start from a clean seed.

---

## 4. Where every file belongs

```
.
├── package.json              # scripts + deps (build, start, test, typecheck)
├── tsconfig.json             # strict TS for the dashboard
├── vite.config.ts            # client root, build → dist/, dev proxy /api
├── Dockerfile                # Alpine image, builds the client, runs `npm start`
├── client/
│   ├── index.html
│   └── src/
│       ├── main.tsx          # React entry
│       ├── App.tsx           # the 8 routes
│       ├── api.ts            # typed fetch wrapper for every endpoint
│       ├── types.ts          # Strategy / settings / journal / performance types
│       ├── styles.css        # design system
│       ├── hooks/useStatus.ts        # polls /api/status for the header
│       ├── components/Layout.tsx     # sidebar + top bar + connection pills
│       ├── components/ui.tsx         # Card, Field, Toggle, badges, formatting
│       └── pages/
│           ├── Home.tsx              # 1. Home
│           ├── Strategies.tsx        # 2. My Strategies
│           ├── StrategyEditor.tsx    # 3. Strategy Editor + interpreter review
│           ├── Backtesting.tsx       # 4. Backtesting + performance dashboard
│           ├── DemoTrading.tsx       # 5. Demo Trading (+ demo-only results)
│           ├── Journal.tsx           # 6. Trading Journal (search/filter/export)
│           ├── EaSettings.tsx        # 7. EA Settings (token, URL)
│           ├── RiskManagement.tsx    # 8. Risk Management
│           └── NotFound.tsx
├── mt5/
│   └── ReedohEA.mq5         # the Expert Advisor (copy to MQL5/Experts, compile F7)
├── docs/
│   ├── USER-GUIDE.md        # how to use every part of the system
│   └── MT5-SETUP.md         # EA installation + interface contract
└── server/
    ├── index.js              # Express app: routes, validation, SPA fallback
    ├── store.js              # JSON store, atomic write, seed, demo-only defaults
    ├── strategy.js           # vocabulary, normalisation, validation, activation gate
    ├── interpreter.js        # plain English → structured conditions, approval gate
    ├── performance.js        # win rate, profit factor, drawdown, version comparison
    ├── strategy.test.js      # validation + strategy API tests
    ├── interpreter.test.js   # rule interpretation tests
    ├── ea.test.js            # EA plan/journal endpoint tests
    └── performance.test.js   # statistics + performance API tests
```

---

## 5. Using the Strategy Editor

1. Open **My Strategies → New strategy**.
2. Give it a name, keep the symbol on **Volatility 75 Index**.
3. Write your rules in plain English under **Entry rules**, **Exit rules** and **Notes**.
4. Add **entry conditions** as structured rows — indicator/price source, operator, value, timeframe.
5. Choose how the stop-loss and take-profit are defined (points, ATR multiple, %, or none).
6. Pick your **timeframes** and **indicators** so the EA knows what data to load.
7. **Save draft** as often as you like; every save that changes a condition bumps the version.
8. **Interpret my rules** — see how each line is read, fix whatever is flagged.
9. **Approve these rules**, then **Activate**. Only one strategy is active at a time.

**The editor refuses to guess.** If a condition row is half-filled, or two entry conditions contradict each other (same indicator and timeframe asked to be both above and below the same level), the save is rejected with the exact field named. There is no fallback rule.

Saving an approved strategy clears its approval — you must re-review it before the EA may trade it again.

---

## 6. The Strategy Interpreter

Each rule you write comes back with one of four verdicts:

| Verdict | Meaning |
|---|---|
| **Understood** | Mapped to an executable condition, with the logic shown. |
| **Needs clarification** | Something is missing (timeframe? value?). It says what to add. |
| **Unsupported** | Cannot be expressed with the available indicators; it explains why and suggests a precise rewrite. |
| **Ignored** | Boilerplate such as "wait for my entry conditions" — no condition is invented for it. |

Contradictions are blocking. The interpreter never fills a gap with a guess, and an unapproved strategy never trades.

---

## 7. API contract

All bodies are JSON. Errors use `{ "error": { "code", "message", "fields" } }`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/meta` | Operators, timeframes, symbols, risk bounds, price sources |
| `GET` | `/api/status` | EA connection, active strategy, auto-trading flag |
| `GET` | `/api/strategies` | List strategies (`?q=` search) |
| `POST` | `/api/strategies` | Create (validated) |
| `GET` | `/api/strategies/:id` | Read one |
| `PUT` | `/api/strategies/:id` | Update (validated, bumps version, revokes approval) |
| `DELETE` | `/api/strategies/:id` | Delete |
| `POST` | `/api/strategies/:id/interpretation` | Run the interpreter, store the result |
| `POST` | `/api/strategies/:id/approval` | Approve the interpreted rules (bound to exact rule text) |
| `POST` | `/api/strategies/:id/activation` | `{ "active": true }` — 409 with `missing[]` if incomplete |
| `GET` | `/api/settings` | Global settings, EA status, masked token |
| `PUT` | `/api/settings` | Update settings; `rotateEaToken: true` returns the new token once |
| `GET` | `/api/journal` | Filtered journal (`q`, `direction`, `outcome`, `strategyId`, `source`) |
| `GET` | `/api/journal/export.csv` | CSV export honouring the same filters |
| `GET` | `/api/performance` | Win rate, profit/loss, profit factor, drawdown, version + source comparison |
| `POST` | `/api/ea/heartbeat` | **EA only.** `X-EA-Token` required → returns strategy + limits |
| `GET` | `/api/ea/plan` | **EA only.** Executable plan for the active *and* approved strategy, else `strategy: null` + reason |
| `POST` | `/api/ea/journal` | **EA only.** Records an open/close/rejection/error row |

### Plan response (Stage 4)

```http
GET /api/ea/plan
X-EA-Token: <token from EA Settings>
```

```json
{
  "ok": true,
  "autoTradingEnabled": false,
  "tradingMode": "demo",
  "allowedDirections": "both",
  "risk": { "riskPerTradePercent": 1, "maxDailyLossPercent": 3, "maxTradesPerDay": 3, "maxOpenPositions": 1 },
  "strategy": {
    "id": "str_...",
    "name": "Reedoh Volatility Strategy",
    "version": 2,
    "symbol": "Volatility 75 Index",
    "approved": true,
    "entryConditions": [{ "left": "Close", "operator": "crosses_above", "right": "EMA(50)", "timeframe": "M15" }],
    "exitConditions": [],
    "stopLoss": { "mode": "points", "value": 500 },
    "takeProfit": { "mode": "points", "value": 1000 }
  },
  "reason": null
}
```

`strategy` is `null` with `reason` set to `no_active_strategy` or `strategy_not_approved` whenever the EA must stand aside. A missing or wrong token returns `401` and nothing else.

---

## 8. Safety rules enforced by code

- `tradingMode` defaults to `demo`; setting `live` requires `acknowledgeLiveRisk: true`.
- `autoTradingEnabled` defaults to `false`.
- No stop-loss → no trade; the activation gate refuses a strategy without one.
- Activation is refused when entry conditions, an exit, or SL/TP are missing — the response lists what is missing.
- Unapproved strategies are never handed to the EA, and an edit revokes approval.
- One trade per signal; daily loss limit, daily trade cap and open-position cap are checked before every entry.
- The EA token is generated on first run, stored server-side, and shown only once when rotated.
- MT5 credentials are never part of this application.
- Performance statistics come only from journal rows the EA reported; an empty journal shows an explicit empty state, never a sample curve.

---

## 9. Roadmap

| Stage | Scope | Status |
|---|---|---|
| 1 | Dashboard, strategy editor, validation, API contract | **Done** |
| 2 | Interpreter: plain English → structured rules, per-rule explanation, approve/reject, ambiguity questions | **Done** |
| 3 | MQL5 EA: V75, risk limits, one-trade-per-signal, on-chart status, journal reporting | **Done** |
| 4 | EA ↔ dashboard link: plan delivery, journal ingest, connection status, setup docs | **Done** |
| 5 | Backtesting via MT5 Strategy Tester, demo trading, performance dashboard, version comparison | **Done** |
| 6 | Full system test, installation and usage documentation | **Done** |

---

## 10. Honest limitations

- A profitable backtest never guarantees future profits; nothing in this system claims otherwise.
- The MQL5 source is delivered as code. It cannot be compiled or run against a broker from this environment, so its compilation in MetaEditor and its behaviour on a live chart are verified by you, not here. The dashboard half is covered by the automated tests.
- The JSON store is single-process and fine for one person. Multiple server instances would need a real database.
- Volatility 75 Index is a synthetic instrument offered by Deriv; symbol naming differs per broker (`Volatility 75 Index`, `Volatility 75`, `v75`). Confirm the exact name in Market Watch.
- Trading involves real risk of loss. Test on demo first.
