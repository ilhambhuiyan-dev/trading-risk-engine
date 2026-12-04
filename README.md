# trading-risk-engine

Two small, dependency-free TypeScript modules for platforms that evaluate traders on funded or simulated accounts:

1. **Account rules engine** (`src/rules.ts`): replays a trader's closed trades and reports, rule by rule, whether the account is inside its risk limits and how close it is to passing.
2. **Fill auditor** (`src/fill-audit.ts`): a streaming statistical test that flags accounts profiting from latency or stale quotes rather than skill.

Both are pure functions with no I/O, so they run the same in an API route, a background worker, or a unit test.

## Why this exists

Evaluation platforms let traders prove themselves under fixed rules (profit target, daily loss limit, trailing drawdown, consistency). Two problems come up in practice:

- **Rules have to be exact and explainable.** A trader who is failed needs to know which rule broke and on which trade. The engine names the trade that caused the first hard-rule breach.
- **Instant fills invite latency abuse.** If a platform fills at its displayed price, someone with a faster feed can buy just before the price rises and sell just before it falls. No single fill looks wrong; the pattern only appears across many fills. The auditor catches the pattern without keeping trade history.

## Account rules

| Rule | Kind | What it checks |
|---|---|---|
| `daily_loss` | hard | Loss within one UTC day stays above the limit |
| `trailing_drawdown` | hard | Equity never falls the limit below its high-water mark |
| `profit_target` | soft | Net profit reaches the target |
| `trading_days` | soft | Enough distinct trading days |
| `consistency` | soft | No single day makes too much of the total profit |
| `risk_per_trade` | soft | Planned risk per trade stays under a share of the balance |

Hard rules end the account (status `FAILED`, with the breaching trade). Soft rules only block a pass (status `ACTIVE` until all are met, then `PASSED`). Trades are sorted by close time, so input order does not matter.

## Fill auditor

After each fill, compare the fill price with the mid price a moment later and record the move in basis points from the trader's side:

```
favourable_bps = (later_mid - fill_price) / fill_price * 10,000   (negated for sells)
```

Honest trading averages about zero over a one-second horizon. The auditor keeps a running mean and variance with **Welford's algorithm** (numerically stable, O(1) memory per account) and flags an account only when all three hold after a minimum sample size:

- the mean favourable move is above a threshold in basis points,
- the **t-statistic** of that mean is high (it is unlikely to be noise),
- the share of favourable fills is well above half.

Requiring all three keeps false positives low: a lucky streak has a high win rate but a low t-statistic, and a few big winners have a high mean but a low win rate. A flag is sticky, so the account stays in review until a person clears it.

## Usage

```ts
import { evaluateAccount, EXAMPLE_POLICY } from "./src/rules.ts";
import { addSample, emptyAudit, favourableBps } from "./src/fill-audit.ts";

const report = evaluateAccount(trades, EXAMPLE_POLICY);
// report.status: "ACTIVE" | "PASSED" | "FAILED", report.breach: { rule, tradeId } | null

let audit = emptyAudit();
audit = addSample(audit, favourableBps("buy", 100.0, 100.03));
```

The policy values in `EXAMPLE_POLICY` and `EXAMPLE_AUDIT_POLICY` are illustrative; each platform sets its own.

## Run it

Requires Node.js 22.6 or newer (uses built-in TypeScript type stripping, no build step, no dependencies).

```bash
npm test
npm run demo
```

## Design notes

- **Pure functions over stored state.** Rules recompute from trades, so a fix to a rule re-evaluates every account consistently.
- **Breach attribution.** Hard rules are checked after every trade, so support can say exactly which trade ended the account.
- **Streaming statistics.** The auditor stores four numbers per account instead of every fill.
- **Deterministic tests.** Randomized tests use a seeded generator, so they never flake.

## License

MIT
