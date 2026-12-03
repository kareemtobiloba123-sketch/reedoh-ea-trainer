# Reedoh EA Trainer

A personal, beginner-friendly trading system with two halves:

1. **A strategy training dashboard** (this repository) — where you write, save, review and test your trading rules in plain English.
2. **A MetaTrader 5 Expert Advisor** — the only component that talks to your broker and places orders.

> **Stage 1 is what is built and running today: the dashboard, the strategy editor, the validation rules and the API contract the EA will use.** The interpreter (Stage 2), the MQL5 EA (Stage 3) and backtesting (Stage 5) follow on the same foundation. Pages that belong to later stages say so plainly instead of showing invented data.

---

## 1. Architecture

```
┌────────────────────────────┐        HTTPS + JSON        ┌──────────────────────────┐
│  Dashboard (React + TS)    │  ────────────────────────► │  API server (Node/Expr.) │
│  client/ → dist/           │  ◄──────────────────────── │  server/                 │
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
| Dashboard | API | Read/write strategies, settings, journal | Same-origin session (no MT5 credentials) |
| EA | API | Heartbeat + fetch the approved active strategy | `X-EA-Token` header |
| EA | MT5 terminal | Orders, prices, account info | MT5 terminal login (never leaves your machine) |
| API | EA | Risk limits, direction filter, auto-trading flag | Returned in the heartbeat response |

**Deliberate boundaries**

- The dashboard **never** stores or requests your MT5 password or broker login. Only the EA, running inside your own terminal, has that.
- The API never places orders and never connects to a broker. It is a rule store and a settings board.
- A strategy is sent to the EA **only** when it is both `active` and `approved`. Approval comes from the Stage 2 interpreter, not from the editor.
- The EA defaults to **demo only**. Live trading needs an explicit confirmation in Demo Trading *and* a live account inside MT5.

---

## 2. Technology

| Layer | Choice | Why |
|---|---|---|
| Dashboard | React 19 + TypeScript + Vite | Typed strategy model, instant dev reload, one static build |
| API | Node 20 + Express 5 (ESM) | One process serves the built dashboard and the API on `PORT` |
| Storage | JSON document store with atomic writes | Zero setup for a personal tool; isolated behind `server/store.js` so it can become SQLite later |
| Tests | `node --test` (built in) | No extra test framework to maintain |
| EA | MQL5 (Stage 3) | Required by MetaTrader 5 |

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
npm test            # API + validation tests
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
├── client/
│   ├── index.html
│   └── src/
│       ├── main.tsx          # React entry
│       ├── App.tsx           # the 8 routes
│       ├── api.ts            # typed fetch wrapper for every endpoint
│       ├── types.ts          # Strategy / settings / journal types (mirror the API)
│       ├── styles.css        # design system
│       ├── hooks/useStatus.ts        # polls /api/status for the header
│       ├── components/Layout.tsx     # sidebar + top bar + connection pills
│       ├── components/ui.tsx         # Card, Field, Toggle, badges, formatting
│       └── pages/
│           ├── Home.tsx              # 1. Home
│           ├── Strategies.tsx        # 2. My Strategies
│           ├── StrategyEditor.tsx    # 3. Strategy Editor (the core of Stage 1)
│           ├── Backtesting.tsx       # 4. Backtesting (Stage 5 placeholder)
│           ├── DemoTrading.tsx       # 5. Demo Trading
│           ├── Journal.tsx           # 6. Trading Journal
│           ├── EaSettings.tsx        # 7. EA Settings
│           ├── RiskManagement.tsx    # 8. Risk Management
│           └── NotFound.tsx
└── server/
    ├── index.js              # Express app: routes, validation, SPA fallback
    ├── store.js              # JSON store, atomic write, seed, demo-only defaults
    ├── strategy.js           # vocabulary, normalisation, validation, activation gate
    └── strategy.test.js      # validation + API tests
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
8. When validation is clean, **Activate**. Only one strategy is active at a time.

**The editor refuses to guess.** If a condition row is half-filled, or two entry conditions contradict each other (same indicator and timeframe asked to be both above and below the same level), the save is rejected with the exact field named. There is no fallback rule.

Saving an approved strategy clears its approval — you must re-review it in Stage 2 before the EA may trade it again.

---

## 6. API contract (the interface the EA will use)

All bodies are JSON. Errors use `{ "error": { "code", "message", "fields" } }`.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/meta` | Operators, timeframes, symbols, risk bounds, price sources |
| `GET` | `/api/status` | EA connection, active strategy, auto-trading flag |
| `GET` | `/api/strategies` | List strategies (`?q=` search) |
| `POST` | `/api/strategies` | Create (validated) |
| `GET` | `/api/strategies/:id` | Read one |
| `PUT` | `/api/strategies/:id` | Update (validated, bumps version) |
| `DELETE` | `/api/strategies/:id` | Delete |
| `POST` | `/api/strategies/:id/activation` | `{ "active": true }` — 409 with `missing[]` if incomplete |
| `GET` | `/api/settings` | Global settings, EA status, masked token |
| `PUT` | `/api/settings` | Update settings; `rotateEaToken: true` returns the new token once |
| `GET` | `/api/journal` | Filtered journal (`q`, `direction`, `outcome`, `strategyId`) |
| `GET` | `/api/journal/export.csv` | CSV export |
| `POST` | `/api/ea/heartbeat` | **EA only.** `X-EA-Token` required → returns strategy + limits |

### Heartbeat (Stage 3/4)

```http
POST /api/ea/heartbeat
X-EA-Token: <token from EA Settings>
Content-Type: application/json

{ "terminal": "MetaTrader 5 build 4755", "account": "12345678", "accountType": "demo", "symbol": "Volatility 75 Index" }
```

The response contains `autoTradingEnabled`, `tradingMode`, `allowedDirections`, the risk limits, and `strategy` — `null` unless a strategy is active **and** approved. A missing or wrong token returns `401` and nothing else.

---

## 7. Safety rules enforced by code

- `tradingMode` defaults to `demo`; setting `live` requires `acknowledgeLiveRisk: true`.
- `autoTradingEnabled` defaults to `false`.
- Activation is refused when entry conditions, an exit, or SL/TP are missing — the response lists what is missing.
- Unapproved strategies are never handed to the EA.
- The EA token is generated on first run, stored server-side, and shown only once when rotated.
- MT5 credentials are never part of this application.

---

## 8. Roadmap

| Stage | Scope | Status |
|---|---|---|
| 1 | Dashboard, strategy editor, validation, API contract | **Done** |
| 2 | Interpreter: plain English → structured rules, per-rule explanation, approve/reject, ambiguity questions | Next |
| 3 | MQL5 EA: V75, risk limits, one-trade-per-signal, on-chart status, journal reporting | Planned |
| 4 | EA ↔ dashboard link: heartbeat, approved strategy delivery, connection status | Planned |
| 5 | Backtesting via MT5 Strategy Tester, demo trading, performance dashboard, version comparison | Planned |
| 6 | Full system test, installation and usage documentation | Planned |

---

## 9. Honest limitations

- A profitable backtest never guarantees future profits; nothing in this system claims otherwise.
- The JSON store is single-process and fine for one person. Multiple server instances would need a real database.
- Volatility 75 Index is a synthetic instrument offered by Deriv; symbol naming differs per broker (`Volatility 75 Index`, `Volatility 75`, `v75`). Confirm the exact name in Market Watch.
- Trading involves real risk of loss. Test on demo first.
